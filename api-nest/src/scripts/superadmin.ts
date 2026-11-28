/**
 * Da (o quita) el rol de superadministrador a un usuario de la instalación principal.
 * Solo desde la consola del servidor: la web nunca puede asignar este rol.
 *
 *   npm run superadmin -- <usuario>            el usuario pasa a SUPERADMIN (debe existir y estar activo)
 *   npm run superadmin -- <usuario> --quitar   vuelve a ADMIN
 *
 * El superadministrador ve "Administración → Empresas": todas las instalaciones de este servidor.
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { RegistroAuditoria } from '../auditoria/registro-auditoria.entity';
import { cargarEnv } from '../common/archivo-env';
import { uuid7 } from '../common/uuid7';
import { opcionesSqlServer } from '../database/opciones';
import { Usuario } from '../identidad/usuario.entity';

async function main() {
  const nombreUsuario = process.argv[2]?.toLowerCase();
  const quitar = process.argv.includes('--quitar');
  if (!nombreUsuario || nombreUsuario.startsWith('--')) {
    console.error('Uso: npm run superadmin -- <usuario> [--quitar]');
    process.exit(2);
  }
  if (process.env.SCANGP_ENV?.trim()) {
    throw new Error('El superadministrador solo existe en la instalación principal (sin SCANGP_ENV): las empresas clientes no lo tienen.');
  }
  cargarEnv();
  const db = await new DataSource(opcionesSqlServer(process.env, 'app')).initialize();
  try {
    await db.transaction(async (em) => {
      const u = await em.findOneBy(Usuario, { nombreUsuario });
      if (!u) throw new Error(`No existe el usuario "${nombreUsuario}". Créalo primero en la web (Usuarios) o con npm run admin:crear.`);
      if (!u.activo) throw new Error(`El usuario "${nombreUsuario}" está inactivo.`);
      const antes = u.rol;
      const despues = quitar ? 'ADMIN' : 'SUPERADMIN';
      if (antes === despues) { console.log(`"${nombreUsuario}" ya es ${despues}.`); return; }
      if (quitar && antes !== 'SUPERADMIN') throw new Error(`"${nombreUsuario}" no es superadministrador.`);
      u.rol = despues;
      // Cerrar sus sesiones: el nuevo rol aplica desde el próximo inicio de sesión.
      u.credencialesCambiadasEn = new Date();
      await em.save(u);
      await em.insert(RegistroAuditoria, em.create(RegistroAuditoria, {
        id: uuid7(), fecha: new Date(), usuarioNombre: 'consola', accion: quitar ? 'usuarios.quitar-superadmin' : 'usuarios.dar-superadmin',
        entidad: 'usuario', entidadId: u.id, resultado: 'OK', antes: { rol: antes }, despues: { rol: despues },
        detalle: 'Desde la consola del servidor (npm run superadmin)',
      }));
      console.log(`\n"${nombreUsuario}" ahora es ${despues === 'SUPERADMIN' ? 'superadministrador' : 'administrador'}.`);
      console.log('Debe volver a iniciar sesión. ' + (despues === 'SUPERADMIN' ? 'Verá "Administración → Empresas".\n' : '\n'));
    });
  } finally {
    await db.destroy();
  }
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
