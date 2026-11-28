import { API_KEY, crearAppPruebas, inventario, sufijo } from './app-pruebas';

/** ScanGP 1.2: la persona indica sede, oficina y quién usa el equipo; la web lo vincula salvo conflictos. */
describe('Declaración desde ScanGP (SQL Server)', () => {
  let ctx: Awaited<ReturnType<typeof crearAppPruebas>>;
  let auth: Record<string, string>;
  const s = sufijo();
  const anteriores = process.env.SCANGP_REGISTRO_AUTOMATICO;
  const ids: Record<string, string> = {};
  const datos = (declarado: object | null) => inventario((p) => {
    p.equipo.nombreEquipo = 'DECL-' + s;
    p.equipo.uuid = '77777777-6666-5555-4444-' + s.padStart(12, '0').replace(/[^0-9a-f]/g, 'b');
    p.equipo.numeroSerie = 'DECL-SERIE-' + s;
    p.equipo.usuario = null as unknown as string;
    p.discos = [];
    p.monitores = [];
    (p as Record<string, unknown>).declarado = declarado;
  });
  const escanear = (p: object) => ctx.api().post('/api/inventario').set('X-Api-Key', API_KEY).send(p).expect(200);
  const get = (url: string) => ctx.api().get(url).set(auth).expect(200);
  const post = (url: string, body: object) => ctx.api().post(url).set(auth).send(body).expect(201);
  const activo = async () => (await get('/api/activos/' + ids.activo)).body;
  const pendientes = async () => (await get('/api/discrepancias?activoId=' + ids.activo)).body as { id: string; tipo: string; detalle: any }[];

  beforeAll(async () => {
    ctx = await crearAppPruebas();
    process.env.SCANGP_REGISTRO_AUTOMATICO = 'true';
    auth = (await ctx.crearUsuario('ADMIN')).auth;
    ids.sede = (await post('/api/organizacion/sedes', { nombre: 'Sede Decl ' + s })).body.id;
    ids.oficina = (await post('/api/organizacion/ubicaciones', { nombre: 'Contabilidad ' + s, tipo: 'PUESTO', sedeId: ids.sede })).body.id;
    ids.almacen = (await post('/api/organizacion/ubicaciones', { nombre: 'Almacén ' + s, tipo: 'ALMACEN', sedeId: ids.sede })).body.id;
    ids.ana = (await post('/api/organizacion/personas', { nombre: `Ána Declarada ${s}` })).body.id;
    ids.beto = (await post('/api/organizacion/personas', { nombre: `Beto Declarado ${s}` })).body.id;
  });
  afterAll(async () => {
    if (anteriores === undefined) delete process.env.SCANGP_REGISTRO_AUTOMATICO;
    else process.env.SCANGP_REGISTRO_AUTOMATICO = anteriores;
    await ctx?.app.close();
  });

  it('las listas de ScanGP exigen la clave y no muestran almacenes', async () => {
    await ctx.api().get('/api/inventario/opciones').expect(401);
    const r = await ctx.api().get('/api/inventario/opciones').set('X-Api-Key', API_KEY).expect(200);
    const sede = r.body.sedes.find((x: { id: string }) => x.id.toLowerCase() === ids.sede.toLowerCase());
    expect(sede.ubicaciones.map((u: { id: string }) => u.id.toLowerCase())).toEqual([ids.oficina.toLowerCase()]);
  });

  it('la búsqueda de personas pide 3 letras e ignora tildes y mayúsculas', async () => {
    const buscar = (q: string) => ctx.api().get('/api/inventario/personas').query({ q }).set('X-Api-Key', API_KEY).expect(200);
    expect((await buscar('an')).body).toEqual([]);
    const r = await buscar(`ana declarada ${s}`);
    expect(r.body).toHaveLength(1);
    expect(r.body[0]).toEqual({ id: expect.any(String), nombre: `Ána Declarada ${s}`, area: null });
  });

  it('un equipo nuevo queda en la sede indicada y asignado a quien se identificó', async () => {
    const r = await escanear(datos({ sedeId: ids.sede, personaId: ids.ana }));
    ids.activo = r.body.activoId;
    const a = await activo();
    expect(a.ubicacionNombre).toBe(`Sede Decl ${s} › General`);
    expect(a.asignacion.personaId.toLowerCase()).toBe(ids.ana.toLowerCase());
    expect(await pendientes()).toEqual([]);
  });

  it('una oficina de la misma sede se aplica como discrepancia si ya tenía ubicación', async () => {
    await escanear(datos({ sedeId: ids.sede, ubicacionId: ids.oficina, personaId: ids.ana }));
    const [d] = await pendientes();
    expect(d.tipo).toBe('UBICACION_DISTINTA');
    await post(`/api/discrepancias/${d.id}/aceptar`, {});
    expect((await activo()).ubicacionNombre).toBe(`Sede Decl ${s} › Contabilidad ${s}`);
  });

  it('si ya está asignado a otra persona, no lo cambia solo: TI acepta y se transfiere', async () => {
    await escanear(datos({ sedeId: ids.sede, ubicacionId: ids.oficina, personaId: ids.beto }));
    expect((await activo()).asignacion.personaId.toLowerCase()).toBe(ids.ana.toLowerCase());
    const [d] = await pendientes();
    expect(d.tipo).toBe('RESPONSABLE_DISTINTO');
    // Repetir el escaneo no duplica la discrepancia.
    await escanear(datos({ sedeId: ids.sede, ubicacionId: ids.oficina, personaId: ids.beto }));
    expect(await pendientes()).toHaveLength(1);
    await post(`/api/discrepancias/${d.id}/aceptar`, {});
    expect((await activo()).asignacion.personaId.toLowerCase()).toBe(ids.beto.toLowerCase());
  });

  it('un nombre que no está registrado queda para TI, que al aceptar lo registra y le asigna el equipo', async () => {
    await escanear(datos({ sedeId: ids.sede, ubicacionId: ids.oficina, personaNombre: `  Carla   Nueva ${s} ` }));
    const [d] = await pendientes();
    expect(d.tipo).toBe('RESPONSABLE_DESCONOCIDO');
    await post(`/api/discrepancias/${d.id}/aceptar`, {});
    const a = await activo();
    expect(a.asignacion.responsable).toBe(`Carla Nueva ${s}`);
  });

  it('un escaneo sin declaración (ScanGP 1.1 o modo silencioso) no cambia nada', async () => {
    const antes = await activo();
    await escanear(datos(null));
    const despues = await activo();
    expect(despues.asignacion.personaId).toBe(antes.asignacion.personaId);
    expect(despues.ubicacionNombre).toBe(antes.ubicacionNombre);
    await ctx.api().post('/api/inventario').set('X-Api-Key', API_KEY).send(datos({ personaId: 'no-es-un-id' })).expect(400);
  });
});
