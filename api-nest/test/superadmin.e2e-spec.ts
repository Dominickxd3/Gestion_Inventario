import { Usuario } from '../src/identidad/usuario.entity';
import { crearAppPruebas } from './app-pruebas';

/** Superadministrador: todo lo del administrador + Empresas. Solo se asigna desde la consola. */
describe('Superadministrador (SQL Server)', () => {
  let ctx: Awaited<ReturnType<typeof crearAppPruebas>>;
  let admin: Awaited<ReturnType<typeof ctx.crearUsuario>>;
  let superadmin: Awaited<ReturnType<typeof ctx.crearUsuario>>;
  let idSuper: string;

  beforeAll(async () => {
    ctx = await crearAppPruebas();
    admin = await ctx.crearUsuario('ADMIN');
    // Como hace "npm run superadmin": cambio de rol directo en la base, nunca desde la web.
    const base = await ctx.crearUsuario('ADMIN');
    const u = await ctx.db.getRepository(Usuario).findOneByOrFail({ nombreUsuario: base.nombreUsuario });
    idSuper = u.id;
    await ctx.db.getRepository(Usuario).update(u.id, { rol: 'SUPERADMIN' });
    superadmin = base;
  });
  afterAll(async () => {
    await ctx?.app.close();
  });

  it('el administrador de la empresa no entra a Empresas', async () => {
    await ctx.api().get('/api/empresas').set(admin.auth).expect(403);
    await ctx.api().post('/api/empresas').set(admin.auth).send({}).expect(403);
  });

  it('el superadministrador entra a Empresas (aquí el cuerpo vacío se rechaza por validación, no por permiso)', async () => {
    const r = await ctx.api().post('/api/empresas').set(superadmin.auth).send({}).expect(400);
    expect(r.body.message).toEqual(expect.arrayContaining(['Escribe el nombre de la empresa']));
  });

  it('el superadministrador puede todo lo del administrador', async () => {
    await ctx.api().get('/api/usuarios').set(superadmin.auth).expect(200);
    await ctx.api().get('/api/auditoria').set(superadmin.auth).expect(200);
  });

  it('la web no puede asignar el rol de superadministrador', async () => {
    await ctx.api().post('/api/usuarios').set(admin.auth).send({ nombreUsuario: 'quiere-ser-super', nombre: 'X', rol: 'SUPERADMIN' }).expect(400);
    const otro = (await ctx.api().post('/api/usuarios').set(superadmin.auth).send({ nombreUsuario: `otro-${Date.now()}`, nombre: 'Otro', rol: 'TECNICO' }).expect(201)).body.usuario;
    await ctx.api().patch(`/api/usuarios/${otro.id}`).set(superadmin.auth).send({ rol: 'SUPERADMIN' }).expect(400);
  });

  it('un administrador no puede modificar ni restablecer al superadministrador', async () => {
    await ctx.api().patch(`/api/usuarios/${idSuper}`).set(admin.auth).send({ activo: false }).expect(403);
    await ctx.api().post(`/api/usuarios/${idSuper}/restablecer-password`).set(admin.auth).expect(403);
  });
});
