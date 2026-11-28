/**
 * Gestor de instalaciones: la instalación principal enciende y vigila las de los clientes.
 *
 * - Al arrancar la principal, enciende cada empresa con AUTOINICIO=true (por defecto) en su .env.
 * - Si una empresa se cae, la vuelve a encender (como mucho 5 veces en 10 minutos; luego avisa el error).
 * - Detener desde Administración → Empresas la apaga y guarda AUTOINICIO=false, así sigue apagada tras reiniciar.
 * - Cada empresa escribe su salida en data/clientes/<cliente>/scangp.log.
 *
 * Si la principal se reinicia, adopta las empresas que siguen corriendo (archivo scangp.pid) en vez de duplicarlas.
 */
import { ChildProcess, spawn } from 'child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { RAIZ_API } from '../common/archivo-env';
import { leerEnv, listarInstalaciones, obtenerInstalacion, PRINCIPAL, type Instalacion } from './instalaciones';

export type EstadoGestion = 'ENCENDIDA' | 'ARRANCANDO' | 'APAGADA' | 'EXTERNA' | 'ERROR';

interface Proceso {
  hijo?: ChildProcess;
  pid?: number;
  desde?: Date;
  caidas: number[];
  error?: string;
  arrancando?: boolean;
}

const MAX_CAIDAS = 5;
const VENTANA_CAIDAS = 10 * 60_000;

const carpeta = (codigo: string) => join(RAIZ_API, 'data', 'clientes', codigo);
const archivoPid = (codigo: string) => join(carpeta(codigo), 'scangp.pid');
export const archivoLog = (codigo: string) => join(carpeta(codigo), 'scangp.log');

function vivo(pid: number | undefined) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function responde(puerto: number) {
  try {
    await fetch(`http://127.0.0.1:${puerto}/api/auth/yo`, { signal: AbortSignal.timeout(2000) });
    return true;
  } catch {
    return false;
  }
}

/** Cambia (o agrega) una línea CLAVE=valor del .env de la empresa. */
function fijarEnv(archivo: string, clave: string, valor: string) {
  let t = readFileSync(archivo, 'utf8');
  const re = new RegExp(`^${clave}=.*$`, 'm');
  t = re.test(t) ? t.replace(re, `${clave}=${valor}`) : `${t.replace(/\s*$/, '')}\n${clave}=${valor}\n`;
  writeFileSync(archivo, t);
}

/**
 * Entorno limpio para la empresa: sin las variables de la instalación principal (base, claves, puerto),
 * que si se heredaran pisarían las de su propio .env.
 */
function entornoDe(i: Instalacion): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const principal = join(RAIZ_API, '.env');
  const propias = existsSync(principal) ? Object.keys(leerEnv(principal)) : [];
  for (const k of [...propias, ...Object.keys(i.env)]) delete env[k];
  for (const k of Object.keys(env)) if (/^(DB_|JWT_|SCANGP_|API_KEY$|PORT$|DOCUMENTOS_DIR$|WEB_DIR$|SERVIR_WEB$)/.test(k)) delete env[k];
  env.SCANGP_ENV = i.archivo;
  env.SCANGP_GESTOR = 'false';
  return env;
}

class GestorInstalaciones {
  private procesos = new Map<string, Proceso>();
  private vigilancia?: NodeJS.Timeout;
  activo = false;

  /** Lo llama la instalación principal al arrancar (nunca las de clientes ni las pruebas). */
  async arrancar() {
    if (this.activo || process.env.SCANGP_ENV?.trim() || process.env.SCANGP_GESTOR === 'false') return;
    this.activo = true;
    for (const i of listarInstalaciones()) {
      if (i.codigo !== PRINCIPAL && i.env.AUTOINICIO !== 'false') await this.iniciar(i.codigo, false).catch(() => {});
    }
    this.vigilancia = setInterval(() => void this.vigilar(), 15_000);
    this.vigilancia.unref();
  }

  private proceso(codigo: string) {
    let p = this.procesos.get(codigo);
    if (!p) { p = { caidas: [] }; this.procesos.set(codigo, p); }
    return p;
  }

  async iniciar(codigo: string, porUsuario = true) {
    if (codigo === PRINCIPAL) throw new Error('La instalación principal no se administra desde aquí');
    const i = obtenerInstalacion(codigo);
    const p = this.proceso(codigo);
    if (porUsuario) { fijarEnv(i.archivo, 'AUTOINICIO', 'true'); p.caidas = []; p.error = undefined; }
    const puerto = Number(i.env.PORT);

    // ¿Ya corre? (la principal se reinició, o alguien la encendió a mano)
    const pidGuardado = existsSync(archivoPid(codigo)) ? Number(readFileSync(archivoPid(codigo), 'utf8')) : undefined;
    if (vivo(p.pid) || (vivo(pidGuardado) && (await responde(puerto)))) {
      p.pid ??= pidGuardado;
      return;
    }
    if (await responde(puerto)) return;   // la encendieron fuera de ScanGP: se respeta

    const main = join(RAIZ_API, 'dist', 'src', 'main.js');
    if (!existsSync(main)) { p.error = 'Falta compilar la API (npm run build)'; throw new Error(p.error); }
    mkdirSync(carpeta(codigo), { recursive: true });
    const log = openSync(archivoLog(codigo), 'a');
    try {
      writeFileSync(log, `\n=== ${new Date().toISOString()} · encendida por la instalación principal ===\n`);
      const hijo = spawn(process.execPath, [main], {
        cwd: RAIZ_API, env: entornoDe(i), stdio: ['ignore', log, log], windowsHide: true, detached: true,
      });
      hijo.unref();
      p.hijo = hijo;
      p.pid = hijo.pid;
      p.desde = new Date();
      p.arrancando = true;
      setTimeout(() => { p.arrancando = false; }, 20_000).unref();
      if (hijo.pid) writeFileSync(archivoPid(codigo), String(hijo.pid));
      hijo.on('exit', (cod) => {
        if (p.hijo !== hijo) return;
        p.hijo = undefined;
        p.pid = undefined;
        this.alCaer(codigo, `se cerró (código ${cod ?? '?'})`);
      });
    } finally {
      closeSync(log);
    }
  }

  async detener(codigo: string) {
    if (codigo === PRINCIPAL) throw new Error('La instalación principal no se administra desde aquí');
    const i = obtenerInstalacion(codigo);
    fijarEnv(i.archivo, 'AUTOINICIO', 'false');
    const p = this.proceso(codigo);
    const pid = p.pid ?? (existsSync(archivoPid(codigo)) ? Number(readFileSync(archivoPid(codigo), 'utf8')) : undefined);
    p.hijo = undefined;
    p.pid = undefined;
    p.caidas = [];
    p.error = undefined;
    if (vivo(pid)) { try { process.kill(pid!); } catch { /* ya terminó */ } }
    try { unlinkSync(archivoPid(codigo)); } catch { /* no había */ }
  }

  async reiniciar(codigo: string) {
    await this.detener(codigo);
    await new Promise((r) => setTimeout(r, 1500));
    await this.iniciar(codigo);
  }

  private alCaer(codigo: string, motivo: string) {
    let i: Instalacion;
    try { i = obtenerInstalacion(codigo); } catch { return; }
    if (i.env.AUTOINICIO === 'false') return;
    const p = this.proceso(codigo);
    const ahora = Date.now();
    p.caidas = [...p.caidas.filter((t) => ahora - t < VENTANA_CAIDAS), ahora];
    if (p.caidas.length > MAX_CAIDAS) {
      p.error = `Se cayó ${MAX_CAIDAS} veces en 10 minutos (${motivo}). Revisa data/clientes/${codigo}/scangp.log y pulsa Iniciar.`;
      return;
    }
    setTimeout(() => void this.iniciar(codigo, false).catch(() => {}), 3000).unref();
  }

  /** Cada 15 s: enciende las que deberían estar encendidas y no responden. */
  private async vigilar() {
    for (const i of listarInstalaciones()) {
      if (i.codigo === PRINCIPAL || i.env.AUTOINICIO === 'false') continue;
      const p = this.proceso(i.codigo);
      if (p.error || p.arrancando || p.hijo) continue;
      if (!vivo(p.pid) && !(await responde(Number(i.env.PORT)))) this.alCaer(i.codigo, 'no respondía');
    }
  }

  estado(i: Instalacion, enLinea: boolean): { gestion: EstadoGestion; autoinicio: boolean; error: string | null; desde: string | null } {
    const autoinicio = i.env.AUTOINICIO !== 'false';
    const p = this.procesos.get(i.codigo);
    const gestionada = !!p && vivo(p.pid);
    const gestion: EstadoGestion = p?.error ? 'ERROR'
      : enLinea ? (gestionada || !this.activo ? 'ENCENDIDA' : 'EXTERNA')
        : gestionada || p?.arrancando ? 'ARRANCANDO' : 'APAGADA';
    return { gestion, autoinicio, error: p?.error ?? null, desde: gestionada && p?.desde ? p.desde.toISOString() : null };
  }
}

export const gestor = new GestorInstalaciones();
