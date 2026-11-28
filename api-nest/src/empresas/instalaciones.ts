/**
 * Instalaciones de ScanGP que administra el proveedor: la principal (api-nest/.env) y una por cliente
 * (api-nest/clientes/<cliente>.env). Cada una tiene su base y sus inicios de sesión de SQL Server.
 * Lo usan el panel de proveedor y el comando "npm run cliente:nuevo".
 */
import 'reflect-metadata';
import { execFileSync } from 'child_process';
import { randomBytes } from 'crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { DataSource } from 'typeorm';
import { RegistroAuditoria } from '../auditoria/registro-auditoria.entity';
import { RAIZ_API } from '../common/archivo-env';
import { uuid7 } from '../common/uuid7';
import { opcionesSqlServer } from '../database/opciones';
import { hashPassword, passwordTemporal } from '../identidad/password';
import { Usuario } from '../identidad/usuario.entity';

export type Env = Record<string, string>;
export const DIR_CLIENTES = join(RAIZ_API, 'clientes');
export const CODIGO_VALIDO = /^[a-z][a-z0-9-]{1,19}$/;
/** Código con el que el panel muestra la instalación de api-nest/.env. */
export const PRINCIPAL = 'principal';

export interface Instalacion {
  codigo: string;
  archivo: string;
  env: Env;
}

/** Lee un .env a un objeto, sin tocar process.env (no mezcla la configuración de distintos clientes). */
export function leerEnv(ruta: string): Env {
  const r: Env = {};
  for (const linea of readFileSync(ruta, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z_]+)=(.*)$/.exec(linea);
    if (m) r[m[1]] = m[2].trim();
  }
  return r;
}

export function listarInstalaciones(): Instalacion[] {
  const r: Instalacion[] = [];
  const principal = join(RAIZ_API, '.env');
  if (existsSync(principal)) r.push({ codigo: PRINCIPAL, archivo: principal, env: leerEnv(principal) });
  if (existsSync(DIR_CLIENTES)) {
    for (const f of readdirSync(DIR_CLIENTES).filter((x) => x.endsWith('.env')).sort()) {
      r.push({ codigo: f.slice(0, -4), archivo: join(DIR_CLIENTES, f), env: leerEnv(join(DIR_CLIENTES, f)) });
    }
  }
  return r;
}

export function obtenerInstalacion(codigo: string): Instalacion {
  const i = listarInstalaciones().find((x) => x.codigo === codigo);
  if (!i) throw new Error(`No existe la instalación "${codigo}"`);
  return i;
}

const azar = (n: number) => randomBytes(n).toString('base64url');
const contrasena = () => azar(18) + 'Aa1!';

/** Puerto siguiente al mayor que usen las instalaciones (3001, 3002…). */
function siguientePuerto() {
  const usados = listarInstalaciones().map((i) => Number(i.env.PORT ?? 0));
  return Math.max(3000, ...usados) + 1;
}

/** Abre la base de una instalación, ejecuta `fn` y la cierra. */
async function conBase<T>(env: Env, rol: 'app' | 'migraciones', fn: (db: DataSource) => Promise<T>): Promise<T> {
  const db = await new DataSource({ ...opcionesSqlServer(env, rol), logging: false }).initialize();
  try {
    return await fn(db);
  } finally {
    await db.destroy();
  }
}

/** Aplica las migraciones pendientes de una instalación. Devuelve sus nombres. */
export async function migrar(env: Env): Promise<string[]> {
  return conBase(env, 'migraciones', async (db) => (await db.runMigrations({ transaction: 'each' })).map((m) => m.name));
}

/** Primer administrador (o uno nuevo) con contraseña temporal que se cambia al entrar. */
export async function crearAdministrador(env: Env, nombreUsuario: string, nombre: string, origen: string): Promise<string> {
  const temporal = passwordTemporal();
  const hash = await hashPassword(temporal);
  await conBase(env, 'app', (db) => db.transaction(async (em) => {
    if (await em.existsBy(Usuario, { nombreUsuario })) throw new Error(`Ya existe el usuario "${nombreUsuario}"`);
    const u = em.create(Usuario, {
      nombreUsuario, nombre, rol: 'ADMIN', hashPassword: hash, activo: true, debeCambiarPassword: true,
      credencialesCambiadasEn: new Date(), intentosFallidos: 0, bloqueadoHasta: null, ultimoAcceso: null,
    });
    await em.save(u);
    await em.insert(RegistroAuditoria, em.create(RegistroAuditoria, {
      id: uuid7(), fecha: new Date(), usuarioNombre: origen, accion: 'usuarios.crear-admin', entidad: 'usuario', entidadId: u.id,
      resultado: 'OK', despues: { nombreUsuario, nombre, rol: 'ADMIN' }, detalle: `Creado desde ${origen}`,
    }));
  }));
  return temporal;
}

export interface NuevoCliente {
  codigo: string;
  empresa: string;
  puerto?: number;
  /** Instancia de SQL Server, p. ej. .\SQLEXPRESS u OTRO-SERVIDOR\SQLEXPRESS. */
  servidor?: string;
  admin?: string;
  adminNombre?: string;
}

/**
 * Crea la instalación de un cliente: base y logins SQL propios (db/setup.sql), archivo de configuración
 * con claves al azar, migraciones, nombre de la empresa y primer administrador.
 */
export async function crearCliente(o: NuevoCliente, avisar: (paso: string) => void = () => {}) {
  if (!CODIGO_VALIDO.test(o.codigo) || o.codigo === PRINCIPAL) throw new Error('Código inválido: minúsculas, números o guion (2 a 20), empezando con letra');
  const empresa = o.empresa?.trim().slice(0, 160);
  if (!empresa) throw new Error('Falta el nombre de la empresa');
  const archivo = join(DIR_CLIENTES, `${o.codigo}.env`);
  if (existsSync(archivo)) throw new Error(`El cliente "${o.codigo}" ya existe`);
  const puerto = o.puerto ?? siguientePuerto();
  if (!Number.isInteger(puerto) || puerto < 1024 || puerto > 65535) throw new Error('Puerto inválido');
  if (listarInstalaciones().some((i) => Number(i.env.PORT) === puerto)) throw new Error(`El puerto ${puerto} ya lo usa otra instalación`);
  const admin = (o.admin?.trim() || 'admin').toLowerCase();
  if (!/^[a-z0-9._-]{3,64}$/.test(admin)) throw new Error('Usuario administrador inválido');
  mkdirSync(DIR_CLIENTES, { recursive: true });

  const sufijo = o.codigo.replace(/-/g, '_');
  const servidor = o.servidor?.trim() || '.\\SQLEXPRESS';
  const [maquina, instancia = ''] = servidor.split('\\');
  const base = `ScanGP_${sufijo}`;
  const loginApp = `scangp_${sufijo}_app`;
  const loginMig = `scangp_${sufijo}_mig`;
  const claveApp = contrasena();
  const claveMig = contrasena();

  avisar(`Base ${base} e inicios de sesión ${loginApp} / ${loginMig} en ${servidor}`);
  execFileSync('sqlcmd', [
    '-S', servidor, '-E', '-C', '-b', '-i', join(RAIZ_API, 'db', 'setup.sql'),
    '-v', `DB_NAME=${base}`, `APP_LOGIN=${loginApp}`, `MIGRATIONS_LOGIN=${loginMig}`, `APP_PASSWORD=${claveApp}`, `MIGRATIONS_PASSWORD=${claveMig}`,
  ], { stdio: ['ignore', 'ignore', 'pipe'] });

  avisar(`Configuración en clientes/${o.codigo}.env`);
  writeFileSync(archivo, [
    `# ScanGP · ${empresa}. Contiene contraseñas: no lo compartas ni lo subas a git.`,
    `PORT=${puerto}`,
    `API_KEY=${azar(24)}`,
    'SCANGP_EXE=../agente-windows/dist/ScanGP.exe',
    '# URL que usarán los equipos del cliente para enviar su inventario (vacía = IP local de este servidor).',
    'SCANGP_URL_SERVIDOR=',
    '',
    'DB_AUTH=sql',
    `DB_HOST=${maquina === '.' || maquina.toLowerCase() === 'localhost' ? 'localhost' : maquina}`,
    'DB_PORT=1433',
    `DB_INSTANCE=${instancia}`,
    `DB_NAME=${base}`,
    `DB_APP_USER=${loginApp}`,
    `DB_APP_PASSWORD=${claveApp}`,
    `DB_MIGRATIONS_USER=${loginMig}`,
    `DB_MIGRATIONS_PASSWORD=${claveMig}`,
    'DB_TRUST_SERVER_CERTIFICATE=true',
    '',
    `JWT_SECRET=${azar(48)}`,
    'JWT_EXPIRES_IN=8h',
    `DOCUMENTOS_DIR=data/clientes/${o.codigo}/documentos`,
    'SCANGP_REGISTRO_AUTOMATICO=true',
    '# La instalación principal la enciende al arrancar y la reinicia si se cae (false = apagada).',
    'AUTOINICIO=true',
    '',
  ].join('\n'));

  const env = leerEnv(archivo);
  avisar('Migraciones');
  await migrar(env);
  await conBase(env, 'app', (db) => db.query(`UPDATE [itam].[organizacion_config] SET nombre = @0 WHERE id = 1`, [empresa]));

  avisar(`Primer administrador "${admin}"`);
  const temporal = await crearAdministrador(env, admin, o.adminNombre?.trim().slice(0, 120) || `Administrador ${empresa}`, 'Empresas (superadministrador)');
  return { codigo: o.codigo, empresa, archivo, base, servidor, puerto, admin, temporal };
}

export interface EstadoInstalacion {
  codigo: string;
  empresa: string | null;
  puerto: number;
  base: string;
  enLinea: boolean;
  activos: number | null;
  equipos: number | null;
  usuarios: number | null;
  ultimoEscaneo: string | null;
  migracionesPendientes: boolean | null;
  error: string | null;
}

export interface EquipoEmpresa {
  origen: 'ACTIVO' | 'DETECTADO';
  codigo: string | null;
  nombre: string;
  tipo: string | null;
  marca: string | null;
  modelo: string | null;
  serie: string | null;
  responsable: string | null;
  sede: string | null;
  ubicacion: string | null;
  cicloVida: string | null;
  estadoTecnico: string | null;
  procesador: string | null;
  ramGB: number | null;
  sistemaOperativo: string | null;
  usuarioWindows: string | null;
  ultimoReporte: string | null;
}

/**
 * Equipos de una empresa, solo lectura: sus activos (con responsable y ubicación) y los equipos que ScanGP
 * detectó y aún no están registrados. La consulta queda en la auditoría de esa empresa.
 */
export async function equiposDe(i: Instalacion, quien: string) {
  return conLimite(conBase(i.env, 'app', async (db) => {
    const filas: Record<string, unknown>[] = await db.query(`
      SELECT 'ACTIVO' AS origen, a.codigo_patrimonial AS codigo, a.nombre, t.nombre AS tipo, ma.nombre AS marca, mo.nombre AS modelo,
             a.numero_serie AS serie, COALESCE(p.nombre, ar.nombre) AS responsable, s.nombre AS sede, u.nombre AS ubicacion,
             a.ciclo_vida AS cicloVida, a.estado_tecnico AS estadoTecnico, d.resumen, d.ultimo_reporte AS ultimoReporte
      FROM [itam].[activo] a
      JOIN [itam].[tipo_activo] t ON t.id = a.tipo_activo_id
      LEFT JOIN [itam].[modelo] mo ON mo.id = a.modelo_id
      LEFT JOIN [itam].[marca] ma ON ma.id = mo.marca_id
      LEFT JOIN [itam].[ubicacion] u ON u.id = a.ubicacion_id
      LEFT JOIN [itam].[sede] s ON s.id = u.sede_id
      LEFT JOIN [itam].[asignacion] asg ON asg.activo_id = a.id AND asg.hasta IS NULL
      LEFT JOIN [itam].[persona] p ON p.id = asg.persona_id
      LEFT JOIN [itam].[area] ar ON ar.id = asg.area_id
      LEFT JOIN [itam].[dispositivo_detectado] d ON d.activo_id = a.id
      WHERE a.ciclo_vida <> 'DADO_DE_BAJA'
      UNION ALL
      SELECT 'DETECTADO', NULL, d.nombre_equipo, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, d.resumen, d.ultimo_reporte
      FROM [itam].[dispositivo_detectado] d
      WHERE d.activo_id IS NULL AND d.archivado = 0
      ORDER BY 1, 2`);
    const [empresa] = await db.query(`SELECT nombre FROM [itam].[organizacion_config] WHERE id = 1`);
    // Deja constancia en la empresa: el superadministrador del proveedor consultó su inventario.
    await db.getRepository(RegistroAuditoria).insert({
      id: uuid7(), fecha: new Date(), usuarioNombre: `superadmin:${quien}`, accion: 'superadmin.consultar-equipos', entidad: 'activo',
      entidadId: null, resultado: 'OK', detalle: `Consulta de solo lectura desde Empresas, instalación principal (${filas.length} equipos)`,
    } as Partial<RegistroAuditoria> as RegistroAuditoria);

    const equipos: EquipoEmpresa[] = filas.map((f) => {
      let r: Record<string, unknown> = {};
      try { r = typeof f.resumen === 'string' ? JSON.parse(f.resumen) : ((f.resumen as Record<string, unknown>) ?? {}); } catch { /* resumen ilegible */ }
      const texto = (v: unknown) => (v == null || v === '' ? null : String(v));
      return {
        origen: f.origen as EquipoEmpresa['origen'],
        codigo: texto(f.codigo), nombre: String(f.nombre ?? ''),
        tipo: texto(f.tipo) ?? texto(r.tipo), marca: texto(f.marca) ?? texto(r.fabricante), modelo: texto(f.modelo) ?? texto(r.modelo),
        serie: texto(f.serie) ?? texto(r.numeroSerie), responsable: texto(f.responsable), sede: texto(f.sede), ubicacion: texto(f.ubicacion),
        cicloVida: texto(f.cicloVida), estadoTecnico: texto(f.estadoTecnico),
        procesador: texto(r.procesador), ramGB: typeof r.ramGB === 'number' ? r.ramGB : null,
        sistemaOperativo: texto(r.sistemaOperativo), usuarioWindows: texto(r.usuario),
        ultimoReporte: f.ultimoReporte ? new Date(f.ultimoReporte as string).toISOString() : null,
      };
    });
    return { codigo: i.codigo, empresa: (empresa?.nombre as string) ?? i.codigo, equipos };
  }), 20_000);
}

const conLimite = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('Sin respuesta de la base de datos')), ms))]);

/** ¿Está corriendo la API de la instalación? Cualquier respuesta HTTP cuenta como "en línea". */
async function enLinea(puerto: number) {
  try {
    await fetch(`http://127.0.0.1:${puerto}/api/auth/yo`, { signal: AbortSignal.timeout(2500) });
    return true;
  } catch {
    return false;
  }
}

/** Cifras de una instalación: lee su base con su propio usuario de aplicación (solo lectura). */
export async function estado(i: Instalacion): Promise<EstadoInstalacion> {
  const puerto = Number(i.env.PORT ?? 3000);
  const r: EstadoInstalacion = {
    codigo: i.codigo, empresa: null, puerto, base: i.env.DB_NAME ?? 'ScanGP', enLinea: false,
    activos: null, equipos: null, usuarios: null, ultimoEscaneo: null, migracionesPendientes: null, error: null,
  };
  const [vivo] = await Promise.all([
    enLinea(puerto),
    conLimite(conBase(i.env, 'app', async (db) => {
      const [c] = await db.query(`SELECT
          (SELECT nombre FROM [itam].[organizacion_config] WHERE id = 1) AS empresa,
          (SELECT COUNT(*) FROM [itam].[activo] WHERE ciclo_vida <> 'DADO_DE_BAJA') AS activos,
          (SELECT COUNT(*) FROM [itam].[dispositivo_detectado] WHERE archivado = 0) AS equipos,
          (SELECT COUNT(*) FROM [itam].[usuario] WHERE activo = 1) AS usuarios,
          (SELECT MAX(ultimo_reporte) FROM [itam].[dispositivo_detectado]) AS ultimoEscaneo`);
      Object.assign(r, {
        empresa: c.empresa, activos: c.activos, equipos: c.equipos, usuarios: c.usuarios,
        ultimoEscaneo: c.ultimoEscaneo ? new Date(c.ultimoEscaneo).toISOString() : null,
        migracionesPendientes: await db.showMigrations(),
      });
    }), 10_000).catch((e: Error) => { r.error = e.message.slice(0, 200); }),
  ]);
  r.enLinea = vivo;
  return r;
}
