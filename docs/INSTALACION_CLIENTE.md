# Una instalación por cliente

ScanGP se entrega a cada empresa como **una instalación propia**: su base de datos, sus inicios de sesión de SQL Server, su clave para ScanGP.exe, sus usuarios y su dirección web. Varias instalaciones pueden convivir en el mismo servidor; ninguna puede leer los datos de otra.

| Cada cliente tiene | Dónde |
|---|---|
| Base de datos `ScanGP_<cliente>` | SQL Server (el mismo u otro) |
| Inicios de sesión `scangp_<cliente>_app` y `scangp_<cliente>_mig` | SQL Server. Solo abren su base: con el de un cliente, la base de otro responde *Login failed* |
| Configuración y claves (`API_KEY`, `JWT_SECRET`, contraseñas) | `api-nest/clientes/<cliente>.env` (no se sube a git) |
| Puerto propio (3001, 3002…) | La misma API sirve la web, la API y la descarga de ScanGP |
| Nombre de la empresa | Configuración → Nombre de la organización. Se ve en el menú y en la pestaña del navegador |
| Documentos adjuntos | `api-nest/data/clientes/<cliente>/documentos` |

## Superadministrador: gestionar todas las empresas

En la **instalación principal** (la del proveedor, `api-nest/.env`) existe el rol **Superadministrador**: puede todo lo que puede un administrador y, además, ve **Administración → Empresas**, con todas las instalaciones de este servidor:

- estado (en línea / detenida), equipos detectados, activos, usuarios, último escaneo y si su base tiene migraciones pendientes;
- **Nueva empresa**: crea la instalación completa y muestra una sola vez la contraseña temporal de su administrador;
- **Ver sus equipos**: abre en otra pestaña todos los equipos de esa empresa (registrados y detectados sin registrar), con búsqueda, filtro y **Descargar CSV**. Es de solo lectura y queda en la auditoría de esa empresa (`superadmin.consultar-equipos`);
- **Aplicar migraciones** a una empresa.

El rol **solo se asigna desde la consola del servidor**, nunca desde la web:

```powershell
cd api-nest
npm run superadmin -- <usuario>            # el usuario pasa a Superadministrador (vuelve a iniciar sesión)
npm run superadmin -- <usuario> --quitar   # vuelve a Administrador
```

- Un administrador de la empresa no puede asignar el rol, ni editar, desactivar o restablecer la contraseña de un superadministrador.
- Las instalaciones de los clientes (`SCANGP_ENV=clientes/…`) no tienen este rol ni la sección Empresas.

## Crear un cliente

También se puede crear desde **Administración → Empresas → Nueva empresa** (superadministrador). Por consola:

Requisitos: `sqlcmd`, una cuenta de Windows con permiso *sysadmin* en SQL Server y autenticación mixta activada (como en la instalación inicial).

```powershell
cd api-nest
npm run cliente:nuevo -- acme "ACME Perú SAC"
```

Opciones: `--puerto 3005`, `--servidor OTRO-SERVIDOR\SQLEXPRESS`, `--admin jperez --admin-nombre "Juan Pérez"`.

El script crea la base y los inicios de sesión, escribe `clientes/acme.env` con claves al azar, aplica las migraciones, guarda el nombre de la empresa y crea el primer administrador. **La contraseña temporal del administrador se muestra una sola vez**; se cambia en el primer ingreso.

## Encendido automático

La **instalación principal enciende y vigila las de todas las empresas**: al arrancar, enciende cada empresa; si una se cae, la vuelve a encender (si se cae 5 veces en 10 minutos, se detiene y lo muestra en Empresas). Una empresa nueva queda encendida apenas se crea.

Desde **Administración → Empresas** el superadministrador puede **Iniciar**, **Detener** y **Reiniciar** cada empresa. *Detener* la deja apagada también tras reiniciar el servidor (`AUTOINICIO=false` en su `.env`); *Iniciar* lo revierte. La salida de cada empresa queda en `api-nest/data/clientes/<cliente>/scangp.log`.

Para que la principal (y con ella todas las empresas) **arranque sola con Windows**, una vez y como administrador:

```powershell
cd api-nest; npm run build
cd ..web-react; npm run build
cd ..api-nest; powershell -ExecutionPolicy Bypass -File servicioinstalar-inicio-automatico.ps1
```

Registra la tarea programada **ScanGP** (cuenta SYSTEM, al iniciar Windows, se reinicia si se cae). Para quitarla: `servicioquitar-inicio-automatico.ps1`. Con la tarea activa, no ejecutes además `npm run start:dev` en el mismo puerto. En desarrollo (`npm run start:dev`), cada recompilación reinicia también las empresas.

## ScanGP.exe se actualiza solo

Cada vez que se ejecuta (con ventana o `--silencioso`), ScanGP pregunta a **su** servidor qué versión entrega (`GET /api/scangp/version`, con la clave de esa empresa). Si es distinta, la descarga (`/api/scangp/actualizacion`), comprueba su huella SHA-256, se reemplaza y continúa con la nueva; la versión anterior se borra en la siguiente ejecución. Si la carpeta no admite escritura, guarda la nueva en `C:ProgramDataScanGPScanGP.exe`. Si algo falla, escanea con la versión actual: actualizar nunca impide registrar el equipo.

Para publicar una versión: cambia `Version` en `agente-windows/src/Program.cs` y ejecuta `agente-windows/build.ps1`. Todas las empresas la entregan al instante y cada equipo se actualiza en su próximo escaneo. `--sin-actualizar` desactiva la comprobación en una ejecución.

## Actualizar

Al publicar una versión nueva: compilar API y web, y aplicar migraciones a cada cliente:

```powershell
$env:SCANGP_ENV = "clientes/acme.env"; npm run db:migrate
```

## Variables útiles

- `SCANGP_ENV`: archivo de configuración a usar (sin ella, `api-nest/.env`, la instalación principal).
- `SERVIR_WEB=false`: la API no sirve la web (desarrollo con Vite en el puerto 5173).
- `WEB_DIR`: carpeta de la web compilada, si no es `web-react/dist`.

## Pendiente para vender

- **Logo por cliente**: el logo de ScanGP.exe se compila dentro del .exe (hoy, el de Grupo Pecuario).
- **HTTPS y firma de código** (ver README, *Pendiente para producción*).
- **Licencias y facturación**: fuera de ScanGP.
