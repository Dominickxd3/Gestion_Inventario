/**
 * Prepara una instalación de ScanGP para un cliente nuevo (lo mismo que "Nueva empresa" en Administración → Empresas):
 *   npm run cliente:nuevo -- <cliente> "<Nombre de la empresa>" [--puerto 3001] [--servidor .\SQLEXPRESS]
 *                            [--admin admin] [--admin-nombre "Nombre Apellido"]
 *
 * Requiere sqlcmd y una cuenta de Windows con permiso sysadmin en SQL Server (como db/setup.sql).
 * No modifica la instalación actual (api-nest/.env) ni las bases de otros clientes.
 */
import { crearCliente } from '../empresas/instalaciones';

function argumento(nombre: string) {
  const i = process.argv.indexOf(`--${nombre}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const [codigo, empresa] = process.argv.slice(2).filter((a, i, t) => !a.startsWith('--') && !t[i - 1]?.startsWith('--'));
  if (!codigo || !empresa) {
    console.error('Uso: npm run cliente:nuevo -- <cliente> "<Nombre de la empresa>" [--puerto 3001] [--servidor .\\SQLEXPRESS]');
    console.error('  <cliente>: minúsculas, números o guion (2 a 20), p. ej. "acme" o "agro-norte".');
    process.exit(2);
  }
  const puerto = argumento('puerto');
  let paso = 0;
  const r = await crearCliente(
    { codigo, empresa, puerto: puerto ? Number(puerto) : undefined, servidor: argumento('servidor'), admin: argumento('admin'), adminNombre: argumento('admin-nombre') },
    (texto) => console.log(`${++paso}/4  ${texto}…`),
  );
  console.log(`
Listo: ${r.empresa}
  Configuración: clientes/${r.codigo}.env
  Base:          ${r.base} (${r.servidor})
  Dirección:     http://<este servidor>:${r.puerto}
  Administrador: ${r.admin}
  Contraseña temporal: ${r.temporal}   (se pide cambiarla al entrar; no se volverá a mostrar)

Para iniciarla (PowerShell, en api-nest; requiere "npm run build" aquí y en web-react):
  $env:SCANGP_ENV = "clientes/${r.codigo}.env"; node dist/src/main
`);
}

main().catch((e) => {
  console.error(`\nNo se pudo crear el cliente: ${(e as Error).message}`);
  process.exit(1);
});
