import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CircleAlert, Copy, DatabaseZap, ExternalLink, Monitor, Play, Plus, RefreshCw, RotateCw, Square } from 'lucide-react';
import { useConfirmar } from '../../components/crud/Confirmar';
import { Button, Icon, ModalFlotante, PageHeader, PuntoEstado, TextField } from '../../components/ui';
import { TablaCrud } from '../../components/crud/TablaCrud';
import { enviarJson, getJson } from '../../services/http';
import { fechaHora } from '../../lib/formato';

/**
 * Administración → Empresas (solo superadministrador, en la instalación principal).
 * Todas las instalaciones de ScanGP de este servidor: estado, equipos, base de datos; crear empresas y migrar.
 */
export interface Instalacion {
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
  /** La instalación principal enciende y vigila las de las empresas. */
  gestion: 'ENCENDIDA' | 'ARRANCANDO' | 'APAGADA' | 'EXTERNA' | 'ERROR';
  autoinicio: boolean;
  errorGestion: string | null;
}

interface Creada {
  codigo: string;
  empresa: string;
  puerto: number;
  base: string;
  admin: string;
  passwordTemporal: string;
  encendida: boolean;
}

/** Equipos de una empresa en otra pestaña (misma sesión). */
export const abrirEquipos = (codigo: string) => window.open(`/empresas/${codigo}`, '_blank');
const direccion = (puerto: number) => `${window.location.protocol}//${window.location.hostname}:${puerto}`;

export function EmpresasPage() {
  const [filas, setFilas] = useState<Instalacion[]>();
  const [error, setError] = useState<Error>();
  const [nueva, setNueva] = useState(false);
  const [creada, setCreada] = useState<Creada | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const confirmar = useConfirmar();

  const cargar = useCallback(() => {
    setError(undefined);
    getJson<Instalacion[]>('/empresas').then(setFilas).catch((e) => setError(e as Error));
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  const migrar = async (i: Instalacion) => {
    setAviso(`Aplicando migraciones a ${i.empresa ?? i.codigo}…`);
    try {
      const r = await enviarJson<{ aplicadas: string[] }>('POST', `/empresas/${i.codigo}/migrar`, {});
      setAviso(r.aplicadas.length ? `${i.empresa ?? i.codigo}: ${r.aplicadas.length} migración(es) aplicada(s).` : `${i.empresa ?? i.codigo} ya estaba al día.`);
      cargar();
    } catch (e) {
      setAviso(`No se pudo migrar: ${(e as Error).message}`);
    }
  };

  /** Encender tarda unos segundos: se vuelve a consultar a los 4 y a los 10 s. */
  const operar = async (i: Instalacion, accion: 'iniciar' | 'detener' | 'reiniciar') => {
    const nombre = i.empresa ?? i.codigo;
    if (accion === 'detener' && !(await confirmar({
      titulo: `¿Detener ${nombre}?`,
      mensaje: 'Su web y su ScanGP dejan de funcionar hasta que la inicies de nuevo. Sus datos no se tocan.',
      accion: 'Detener', peligro: true,
    }))) return;
    setAviso(`${accion === 'detener' ? 'Deteniendo' : accion === 'iniciar' ? 'Encendiendo' : 'Reiniciando'} ${nombre}…`);
    try {
      await enviarJson('POST', `/empresas/${i.codigo}/${accion}`, {});
      setAviso(accion === 'detener' ? `${nombre} quedó detenida (no se encenderá sola).` : `${nombre} se está encendiendo; en unos segundos aparece En línea.`);
      cargar();
      setTimeout(cargar, 4000);
      setTimeout(cargar, 10000);
    } catch (e) {
      setAviso(`No se pudo ${accion} ${nombre}: ${(e as Error).message}`);
    }
  };

  const totalEquipos = (filas ?? []).reduce((s, i) => s + (i.equipos ?? 0), 0);

  return (
    <>
      <PageHeader
        titulo="Empresas"
        subtitulo={filas
          ? `${filas.length} ${filas.length === 1 ? 'instalación' : 'instalaciones'} · ${totalEquipos.toLocaleString('es')} ${totalEquipos === 1 ? 'equipo detectado' : 'equipos detectados'} en total`
          : 'Instalaciones de ScanGP en este servidor'}
        acciones={<Button icono={RefreshCw} onClick={cargar}>Actualizar</Button>}
      />
      {aviso && <div className="aviso-formulario empresas-aviso" role="status"><span>{aviso}</span></div>}
      <TablaCrud<Instalacion>
        titulo="Empresas"
        filas={filas}
        error={error}
        onReintentar={cargar}
        clave={(i) => i.codigo}
        textoBusqueda={(i) => `${i.empresa ?? ''} ${i.codigo} ${i.base}`}
        nuevo={{ etiqueta: 'Nueva empresa', onClick: () => setNueva(true) }}
        vacio="Todavía no hay instalaciones."
        columnas={[
          {
            encabezado: 'Empresa', ordenar: (i) => i.empresa ?? i.codigo,
            valor: (i) => (
              <span className="proveedor-empresa">
                <a href={`/empresas/${i.codigo}`} target="_blank" rel="noreferrer"><strong>{i.empresa ?? '—'}</strong></a>
                <span className="texto-terciario mono">{i.codigo === 'principal' ? 'esta instalación' : `clientes/${i.codigo}.env`}</span>
              </span>
            ),
          },
          {
            encabezado: 'Estado', ordenar: (i) => (i.error || i.errorGestion ? 3 : i.enLinea ? 0 : i.gestion === 'ARRANCANDO' ? 1 : 2),
            valor: (i) => i.errorGestion
              ? <span title={i.errorGestion}><PuntoEstado tono="problema" texto="Se cae al encender" /></span>
              : i.error ? <span title={i.error}><PuntoEstado tono="problema" texto="Base no disponible" /></span>
              : i.enLinea ? <span title={i.gestion === 'EXTERNA' ? 'Encendida fuera de ScanGP: no se puede detener desde aquí' : 'Se enciende sola al arrancar el servidor'}>
                  <PuntoEstado tono="ok" texto={i.gestion === 'EXTERNA' ? 'En línea (manual)' : 'En línea'} />
                </span>
              : i.gestion === 'ARRANCANDO' ? <PuntoEstado tono="aviso" texto="Encendiendo…" />
              : <PuntoEstado tono="neutro" texto={i.autoinicio ? 'Detenida' : 'Detenida (no se enciende sola)'} />,
          },
          { encabezado: 'Dirección', valor: (i) => <a href={direccion(i.puerto)} target="_blank" rel="noreferrer">:{i.puerto}</a> },
          { encabezado: 'Equipos', numerica: true, ordenar: (i) => i.equipos ?? -1, valor: (i) => i.equipos?.toLocaleString('es') },
          { encabezado: 'Activos', numerica: true, ordenar: (i) => i.activos ?? -1, valor: (i) => i.activos?.toLocaleString('es'), secundaria: true },
          { encabezado: 'Usuarios', numerica: true, ordenar: (i) => i.usuarios ?? -1, valor: (i) => i.usuarios?.toLocaleString('es'), secundaria: true },
          { encabezado: 'Último escaneo', ordenar: (i) => i.ultimoEscaneo ?? '', valor: (i) => (i.ultimoEscaneo ? fechaHora(i.ultimoEscaneo) : <span className="texto-terciario">Nunca</span>) },
          {
            encabezado: 'Base de datos', ordenar: (i) => (i.migracionesPendientes ? 0 : 1),
            valor: (i) => i.migracionesPendientes == null ? null
              : i.migracionesPendientes ? <PuntoEstado tono="aviso" texto="Migraciones pendientes" /> : <PuntoEstado tono="ok" texto="Al día" />,
          },
        ]}
        acciones={[
          { etiqueta: 'Iniciar', icono: Play, grupo: 'encendido', onClick: (i) => void operar(i, 'iniciar'), visible: (i) => i.codigo !== 'principal' && !i.enLinea && i.gestion !== 'ARRANCANDO' },
          { etiqueta: 'Detener', icono: Square, peligro: true, grupo: 'encendido', onClick: (i) => void operar(i, 'detener'), visible: (i) => i.codigo !== 'principal' && i.enLinea && i.gestion !== 'EXTERNA' },
          { etiqueta: 'Reiniciar', icono: RotateCw, onClick: (i) => void operar(i, 'reiniciar'), visible: (i) => i.codigo !== 'principal' && i.enLinea && i.gestion !== 'EXTERNA' },
          { etiqueta: 'Ver sus equipos (otra pestaña)', icono: Monitor, onClick: (i) => abrirEquipos(i.codigo), visible: (i) => !i.error },
          { etiqueta: 'Abrir su web', icono: ExternalLink, onClick: (i) => window.open(direccion(i.puerto), '_blank', 'noopener') },
          { etiqueta: 'Aplicar migraciones', icono: DatabaseZap, onClick: (i) => void migrar(i), visible: (i) => !!i.migracionesPendientes },
        ]}
      />

      {nueva && <NuevaEmpresa onCerrar={() => setNueva(false)} onCreada={(c) => { setNueva(false); setCreada(c); cargar(); }} />}
      {creada && <EmpresaCreada c={creada} onCerrar={() => setCreada(null)} />}
    </>
  );
}

function NuevaEmpresa({ onCerrar, onCreada }: { onCerrar: () => void; onCreada: (c: Creada) => void }) {
  const [v, setV] = useState({ empresa: '', codigo: '', puerto: '', admin: 'admin', adminNombre: '' });
  const [codigoTocado, setCodigoTocado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const cambiar = (k: keyof typeof v, x: string) => setV((a) => ({ ...a, [k]: x }));
  /** "Agro Norte S.A.C." → "agro-norte-sac" (el código se puede cambiar a mano). */
  const sugerido = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\./g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^[^a-z]+/, '').slice(0, 20).replace(/-+$/, '');

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      onCreada(await enviarJson<Creada>('POST', '/empresas', {
        empresa: v.empresa.trim(), codigo: v.codigo.trim(), admin: v.admin.trim() || undefined,
        adminNombre: v.adminNombre.trim() || undefined, puerto: v.puerto ? Number(v.puerto) : undefined,
      }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  return (
    <ModalFlotante
      titulo="Nueva empresa"
      descripcion="Crea su base de datos, sus accesos a SQL Server, su configuración y su primer administrador. Tarda unos segundos."
      onCerrar={onCerrar}
    >
      <form className="formulario" onSubmit={enviar} noValidate>
        {error && (
          <div className="aviso-formulario aviso-formulario-error" role="alert">
            <Icon icono={CircleAlert} />
            <span>{error}</span>
          </div>
        )}
        <TextField etiqueta="Nombre de la empresa" autoFocus value={v.empresa} placeholder="Agro Norte S.A.C."
          onChange={(e) => { cambiar('empresa', e.target.value); if (!codigoTocado) cambiar('codigo', sugerido(e.target.value)); }} />
        <TextField etiqueta="Código" value={v.codigo} ayuda="Identifica su base (ScanGP_<código>) y su archivo de configuración. Minúsculas, números o guion."
          onChange={(e) => { setCodigoTocado(true); cambiar('codigo', e.target.value.toLowerCase()); }} />
        <TextField etiqueta="Puerto (opcional)" inputMode="numeric" value={v.puerto} placeholder="El siguiente libre"
          onChange={(e) => cambiar('puerto', e.target.value.replace(/\D/g, ''))} />
        <TextField etiqueta="Usuario administrador" value={v.admin} autoCapitalize="none" onChange={(e) => cambiar('admin', e.target.value)} />
        <TextField etiqueta="Nombre del administrador (opcional)" value={v.adminNombre} onChange={(e) => cambiar('adminNombre', e.target.value)} />
        <div className="acciones-pagina proveedor-pie">
          <Button onClick={onCerrar}>Cancelar</Button>
          <Button tipo="submit" variante="primario" icono={Plus} disabled={enviando || !v.empresa.trim() || !v.codigo.trim()}>
            {enviando ? 'Creando…' : 'Crear empresa'}
          </Button>
        </div>
      </form>
    </ModalFlotante>
  );
}

/** La contraseña temporal se muestra una sola vez: no se guarda en ningún lado. */
function EmpresaCreada({ c, onCerrar }: { c: Creada; onCerrar: () => void }) {
  const [copiado, setCopiado] = useState(false);
  const url = direccion(c.puerto);
  const texto = `ScanGP · ${c.empresa}\nDirección: ${url}\nUsuario: ${c.admin}\nContraseña temporal: ${c.passwordTemporal}\n(se pide cambiarla al entrar)`;
  return (
    <ModalFlotante titulo={`${c.empresa} está lista`} descripcion="Entrégale estos datos a su administrador. La contraseña temporal no se volverá a mostrar." onCerrar={onCerrar}
      pie={<Button variante="primario" onClick={onCerrar}>Listo</Button>}>
      <dl className="kv kv-1">
        <div className="kv-fila"><dt>Dirección</dt><dd><a href={url} target="_blank" rel="noreferrer">{url}</a></dd></div>
        <div className="kv-fila"><dt>Usuario</dt><dd className="mono">{c.admin}</dd></div>
        <div className="kv-fila"><dt>Contraseña temporal</dt><dd className="mono">{c.passwordTemporal}</dd></div>
        <div className="kv-fila"><dt>Base de datos</dt><dd className="mono">{c.base}</dd></div>
      </dl>
      <p className="texto-secundario">
        {c.encendida
          ? 'Ya está encendida: su web y su ScanGP funcionan desde ahora, y se encenderá sola cada vez que arranque el servidor.'
          : 'Se creó, pero no se pudo encender. Pulsa Iniciar en la lista; si falla, revisa que la API esté compilada (npm run build).'}
      </p>
      <Button icono={Copy} onClick={() => { void navigator.clipboard?.writeText(texto).then(() => setCopiado(true)); }}>
        {copiado ? 'Copiado' : 'Copiar datos de acceso'}
      </Button>
    </ModalFlotante>
  );
}
