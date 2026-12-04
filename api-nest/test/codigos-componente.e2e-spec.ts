import { DataSource } from 'typeorm';
import { opcionesSqlServer } from '../src/database/opciones';
import { ORIGEN_RECODIFICACION } from '../src/database/migraciones/1796000000000-CodigosPorTipoComponente';
import { API_KEY, crearAppPruebas, inventario, sufijo } from './app-pruebas';

type Pieza = { id: string; codigo: string; tipo: string };

/**
 * Códigos de componente por tipo (RAM00001, DIS00001…) y la migración que recodifica los existentes.
 * La migración se revierte y se vuelve a aplicar con datos reales en la base de pruebas.
 */
describe('Códigos de componente por tipo (SQL Server)', () => {
  let ctx: Awaited<ReturnType<typeof crearAppPruebas>>;
  let migraciones: DataSource;
  let auth: Record<string, string>;
  const s = sufijo();
  const anteriores = process.env.SCANGP_REGISTRO_AUTOMATICO;

  const equipo = (n: number) => inventario((p) => {
    p.equipo.nombreEquipo = `COD-${s}-${n}`;
    p.equipo.uuid = '12121212-3434-5656-7878-' + (s + n).padStart(12, '0').replace(/[^0-9a-f]/g, 'b');
    p.equipo.numeroSerie = `COD-SERIE-${s}-${n}`;
    p.discos.forEach((d, i) => (d.numeroSerie = `COD-DISCO-${s}-${n}-${i}`));
    // El inventario base tiene RAM soldada (no rastreable): se usan dos módulos SODIMM extraíbles con serie.
    (p.memoria as { modulos: unknown[] }).modulos = [0, 1].map((i) => ({
      banco: `DIMM ${i}`, capacidadBytes: 8 * 1024 ** 3, velocidadMHz: 3200, fabricante: 'Kingston', numeroParte: 'KVR32S22S8/8',
      numeroSerie: `COD-RAM-${s}-${n}-${i}`, tipo: 'DDR4', formato: 'SODIMM', soldado: false,
    }));
    p.monitores = [];
  });
  const escanear = (p: object) => ctx.api().post('/api/inventario').set('X-Api-Key', API_KEY).send(p).expect(200);
  const piezasDe = async (activoId: string): Promise<Pieza[]> => {
    const r = (await ctx.api().get(`/api/activos/${activoId}/componentes`).set(auth).expect(200)).body;
    return r.instalaciones.map((i: { componente: { id: string; codigo: string; tipo: { codigo: string } } }) => ({
      id: i.componente.id.toLowerCase(), codigo: i.componente.codigo, tipo: i.componente.tipo.codigo,
    }));
  };
  const codigosEnBase = async (ids: string[]) => {
    if (!ids.length) throw new Error('No hay piezas para comprobar (falló una prueba anterior)');
    const filas: { id: string; codigo: string }[] = await migraciones.query(
      `SELECT LOWER(CAST([id] AS varchar(36))) AS id, [codigo] FROM [itam].[componente] WHERE [id] IN (${ids.map((_, i) => '@' + i).join(', ')})`, ids,
    );
    return new Map(filas.map((f) => [f.id, f.codigo]));
  };

  beforeAll(async () => {
    ctx = await crearAppPruebas();
    process.env.SCANGP_REGISTRO_AUTOMATICO = 'true';
    auth = (await ctx.crearUsuario('ADMIN')).auth;
    migraciones = await new DataSource({ ...opcionesSqlServer(process.env, 'migraciones'), logging: false }).initialize();
  });
  afterAll(async () => {
    if (anteriores === undefined) delete process.env.SCANGP_REGISTRO_AUTOMATICO;
    else process.env.SCANGP_REGISTRO_AUTOMATICO = anteriores;
    // Si una prueba falló con la migración revertida, se reaplica: las demás suites usan la misma base.
    if (migraciones?.isInitialized) {
      await migraciones.runMigrations({ transaction: 'each' });
      await migraciones.destroy();
    }
    await ctx?.app.close();
  });

  let piezas: Pieza[] = [];

  it('cada pieza registrada por NexScan recibe el prefijo de su tipo y un correlativo propio', async () => {
    const r = await escanear(equipo(1));
    piezas = await piezasDe(r.body.activoId);
    expect(piezas.map((p) => p.tipo).sort()).toEqual(expect.arrayContaining(['DISCO', 'RAM']));
    for (const p of piezas) {
      const prefijo = p.tipo === 'DISCO' ? 'DIS' : p.tipo === 'RAM' ? 'RAM' : p.tipo.slice(0, 3);
      expect(p.codigo).toMatch(new RegExp(`^${prefijo}\\d{5}$`));
    }
  });

  it('el catálogo informa el prefijo y el último número de cada tipo', async () => {
    const tipos = (await ctx.api().get('/api/catalogo/tipos-componente').set(auth).expect(200)).body as { codigo: string; prefijoCodigo: string; ultimoNumero: number }[];
    expect(tipos).toEqual(expect.arrayContaining([
      expect.objectContaining({ codigo: 'RAM', prefijoCodigo: 'RAM' }),
      expect.objectContaining({ codigo: 'DISCO', prefijoCodigo: 'DIS' }),
      expect.objectContaining({ codigo: 'MONITOR', prefijoCodigo: 'MON' }),
    ]));
    const [{ n }] = await migraciones.query(
      `SELECT COUNT(*) AS n FROM [itam].[componente] c JOIN [itam].[tipo_componente] t ON t.[id] = c.[tipo_componente_id] WHERE t.[codigo] = 'DISCO'`,
    );
    expect(tipos.find((t) => t.codigo === 'DISCO')!.ultimoNumero).toBe(Number(n));
  });

  it('revertir la migración devuelve los códigos globales (C-…) sin perder piezas', async () => {
    await migraciones.undoLastMigration({ transaction: 'each' });
    const codigos = await codigosEnBase(piezas.map((p) => p.id));
    expect(codigos.size).toBe(piezas.length);
    for (const c of codigos.values()) expect(c).toMatch(/^C-\d{6}$/);
    const [{ columnas }] = await migraciones.query(
      `SELECT COUNT(*) AS columnas FROM sys.columns WHERE object_id = OBJECT_ID('itam.tipo_componente') AND name IN ('prefijo_codigo', 'ultimo_numero')`,
    );
    expect(Number(columnas)).toBe(0);
  });

  it('volver a aplicarla recodifica por tipo, deja el cambio en el historial y sincroniza los contadores', async () => {
    const globales = await codigosEnBase(piezas.map((p) => p.id));
    await migraciones.runMigrations({ transaction: 'each' });

    const nuevos = await codigosEnBase(piezas.map((p) => p.id));
    for (const p of piezas) expect(nuevos.get(p.id)).toMatch(p.tipo === 'DISCO' ? /^DIS\d{5}$/ : p.tipo === 'RAM' ? /^RAM\d{5}$/ : /^[A-Z]{3}\d{5}$/);

    const historial: { entidad_id: string; detalle: string }[] = await migraciones.query(
      `SELECT LOWER(CAST([entidad_id] AS varchar(36))) AS entidad_id, [detalle] FROM [itam].[movimiento]
       WHERE [entidad] = 'COMPONENTE' AND JSON_VALUE([detalle], '$.origen') = @0`, [ORIGEN_RECODIFICACION],
    );
    for (const p of piezas) {
      const m = historial.find((h) => h.entidad_id === p.id);
      expect(m).toBeDefined();
      expect(JSON.parse(m!.detalle)).toEqual({ campo: 'codigo', anterior: globales.get(p.id), nuevo: nuevos.get(p.id), origen: ORIGEN_RECODIFICACION });
    }

    const desfasados = await migraciones.query(`
      SELECT t.[codigo] FROM [itam].[tipo_componente] t
      WHERE t.[ultimo_numero] <> (SELECT COUNT(*) FROM [itam].[componente] c WHERE c.[tipo_componente_id] = t.[id])`);
    expect(desfasados).toEqual([]);
    const [{ repetidos }] = await migraciones.query(
      `SELECT COUNT(*) AS repetidos FROM (SELECT [codigo] FROM [itam].[componente] GROUP BY [codigo] HAVING COUNT(*) > 1) r`,
    );
    expect(Number(repetidos)).toBe(0);
  });

  it('las piezas nuevas continúan el correlativo de su tipo después de recodificar', async () => {
    const [{ ultimo }] = await migraciones.query(`SELECT [ultimo_numero] AS ultimo FROM [itam].[tipo_componente] WHERE [codigo] = 'DISCO'`);
    const r = await escanear(equipo(2));
    const discos = (await piezasDe(r.body.activoId)).filter((p) => p.tipo === 'DISCO').map((p) => p.codigo).sort();
    const esperados = discos.map((_, i) => `DIS${String(Number(ultimo) + i + 1).padStart(5, '0')}`);
    expect(discos).toEqual(esperados);
  });
});
