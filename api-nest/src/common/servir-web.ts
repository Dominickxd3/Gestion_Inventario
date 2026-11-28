import { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { existsSync } from 'fs';
import { join, resolve } from 'path';
import { RAIZ_API } from './archivo-env';

/**
 * Instalación por cliente (y panel de proveedor): la misma API sirve la web compilada (web-react/dist),
 * así cada instalación es un solo programa en su puerto.
 * WEB_DIR cambia la carpeta; SERVIR_WEB=false lo desactiva (desarrollo con Vite).
 */
export function servirWeb(app: NestExpressApplication) {
  const dir = resolve(RAIZ_API, process.env.WEB_DIR ?? '../web-react/dist');
  if (process.env.SERVIR_WEB === 'false' || !existsSync(join(dir, 'index.html'))) return;
  app.useStaticAssets(dir, { index: false });
  // Rutas de la web (p. ej. /activos/123): devuelven index.html; /api sigue siendo la API.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' || req.path.startsWith('/api') || !req.accepts('html')) return next();
    res.sendFile(join(dir, 'index.html'));
  });
  console.log(`Web servida desde ${dir}`);
}
