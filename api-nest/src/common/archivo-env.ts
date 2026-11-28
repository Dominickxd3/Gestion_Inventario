import { existsSync } from 'fs';
import { isAbsolute, resolve } from 'path';

/**
 * Una instalación por cliente: cada una lee su propio archivo de configuración.
 *   SCANGP_ENV=clientes/acme.env  → usa ese archivo (relativo a api-nest o ruta absoluta)
 *   sin SCANGP_ENV                → api-nest/.env (como siempre)
 */
export const RAIZ_API = resolve(__dirname, existsSync(resolve(__dirname, '../../package.json')) ? '../..' : '../../..');

export function archivosEnv(): string[] {
  const elegido = process.env.SCANGP_ENV?.trim();
  if (elegido) {
    const ruta = isAbsolute(elegido) ? elegido : resolve(RAIZ_API, elegido);
    if (!existsSync(ruta)) throw new Error(`SCANGP_ENV apunta a ${ruta}, que no existe`);
    return [ruta];
  }
  return [resolve(RAIZ_API, '.env')];
}

/** Carga el archivo de configuración en process.env (sin pisar variables ya definidas). Devuelve su ruta. */
export function cargarEnv(): string | null {
  for (const f of archivosEnv()) {
    if (existsSync(f)) {
      process.loadEnvFile(f);
      return f;
    }
  }
  return null;
}
