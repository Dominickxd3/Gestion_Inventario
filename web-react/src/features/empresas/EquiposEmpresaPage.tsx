import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Download, RefreshCw } from 'lucide-react';
import { Button, PageHeader, PuntoEstado, SelectField } from '../../components/ui';
import { TablaCrud } from '../../components/crud/TablaCrud';
import { getJson } from '../../services/http';
import { haceCuanto } from '../../lib/formato';
import { et } from '../../types/gestion';

interface Equipo {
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

const TONO: Record<string, 'ok' | 'aviso' | 'problema' | 'neutro'> = {
  OPERATIVO: 'ok', CON_FALLAS: 'aviso', AVERIADO: 'problema', IRREPARABLE: 'problema', SIN_EVALUAR: 'neutro',
};

const unir = (...p: (string | null | undefined)[]) => p.filter(Boolean).join(' ') || null;

/** CSV para abrir en Excel (separador ";" y BOM para las tildes). */
function descargarCsv(empresa: string, filas: Equipo[]) {
  const cols: [string, (e: Equipo) => unknown][] = [
    ['Código', (e) => e.codigo], ['Equipo', (e) => e.nombre], ['Tipo', (e) => e.tipo], ['Marca', (e) => e.marca], ['Modelo', (e) => e.modelo],
    ['Serie', (e) => e.serie], ['Responsable', (e) => e.responsable], ['Sede', (e) => e.sede], ['Ubicación', (e) => e.ubicacion],
    ['Estado técnico', (e) => (e.estadoTecnico ? et(e.estadoTecnico) : '')], ['Procesador', (e) => e.procesador], ['RAM (GB)', (e) => e.ramGB],
    ['Sistema operativo', (e) => e.sistemaOperativo], ['Usuario de Windows', (e) => e.usuarioWindows], ['Último reporte', (e) => e.ultimoReporte],
    ['Situación', (e) => (e.origen === 'ACTIVO' ? 'Registrado' : 'Detectado sin registrar')],
  ];
  const celda = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [cols.map(([n]) => celda(n)).join(';'), ...filas.map((f) => cols.map(([, v]) => celda(v(f))).join(';'))].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `equipos-${empresa.replace(/[^\w.-]+/g, '_')}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Administración → Empresas → equipos de una empresa (se abre en otra pestaña; solo lectura). */
export function EquiposEmpresaPage() {
  const { codigo = '' } = useParams();
  const [datos, setDatos] = useState<{ empresa: string; equipos: Equipo[] }>();
  const [error, setError] = useState<Error>();
  const [ver, setVer] = useState<'' | 'ACTIVO' | 'DETECTADO'>('');
  const ahora = Date.now();

  const cargar = useCallback(() => {
    setError(undefined);
    getJson<{ empresa: string; equipos: Equipo[] }>(`/empresas/${codigo}/equipos`)
      .then(setDatos)
      .catch((e) => setError(e as Error));
  }, [codigo]);
  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => { document.title = `Equipos · ${datos?.empresa ?? codigo}`; }, [datos, codigo]);

  const filas = useMemo(() => (datos?.equipos ?? []).filter((e) => !ver || e.origen === ver), [datos, ver]);
  const registrados = datos?.equipos.filter((e) => e.origen === 'ACTIVO').length ?? 0;
  const detectados = (datos?.equipos.length ?? 0) - registrados;

  return (
    <>
        <PageHeader
          migas={[{ etiqueta: 'Empresas', a: '/empresas' }, { etiqueta: datos?.empresa ?? codigo }]}
          titulo={datos?.empresa ?? codigo}
          subtitulo={datos
            ? `${registrados} ${registrados === 1 ? 'equipo registrado' : 'equipos registrados'} · ${detectados} ${detectados === 1 ? 'detectado' : 'detectados'} sin registrar`
            : 'Cargando equipos…'}
          acciones={
            <div className="acciones-pagina">
              <Button icono={RefreshCw} onClick={cargar}>Actualizar</Button>
              <Button icono={Download} disabled={!filas.length} onClick={() => descargarCsv(datos?.empresa ?? codigo, filas)}>Descargar CSV</Button>
            </div>
          }
        />
        <TablaCrud<Equipo>
          titulo={`Equipos de ${datos?.empresa ?? codigo}`}
          filas={datos?.equipos ? filas : undefined}
          error={error}
          onReintentar={cargar}
          clave={(e) => `${e.origen}-${e.codigo ?? e.nombre}`}
          textoBusqueda={(e) => [e.codigo, e.nombre, e.tipo, e.marca, e.modelo, e.serie, e.responsable, e.sede, e.ubicacion, e.usuarioWindows, e.procesador].filter(Boolean).join(' ')}
          filtros={
            <SelectField etiqueta="Ver" value={ver} onChange={(e) => setVer(e.target.value as typeof ver)}
              opciones={[{ valor: '', etiqueta: 'Todos' }, { valor: 'ACTIVO', etiqueta: 'Registrados' }, { valor: 'DETECTADO', etiqueta: 'Detectados sin registrar' }]} />
          }
          vacio="Esta empresa todavía no tiene equipos."
          columnas={[
            { encabezado: 'Código', mono: true, ordenar: (e) => e.codigo ?? '~', valor: (e) => e.codigo ?? <span className="texto-terciario">Sin registrar</span> },
            {
              encabezado: 'Equipo', ordenar: (e) => e.nombre,
              valor: (e) => (
                <span className="proveedor-empresa">
                  <span>{e.nombre}</span>
                  {e.usuarioWindows && <span className="texto-terciario mono">{e.usuarioWindows}</span>}
                </span>
              ),
            },
            { encabezado: 'Tipo', ordenar: (e) => e.tipo ?? '', valor: (e) => (e.tipo && /^[A-Z_]+$/.test(e.tipo) ? et(e.tipo) : e.tipo) },
            { encabezado: 'Marca y modelo', ordenar: (e) => unir(e.marca, e.modelo) ?? '', valor: (e) => unir(e.marca, e.modelo) },
            { encabezado: 'Serie', mono: true, valor: (e) => e.serie, secundaria: true },
            { encabezado: 'Responsable', ordenar: (e) => e.responsable ?? '~', valor: (e) => e.responsable ?? (e.origen === 'ACTIVO' ? <span className="texto-terciario">Sin asignar</span> : null) },
            { encabezado: 'Ubicación', ordenar: (e) => unir(e.sede, e.ubicacion) ?? '~', valor: (e) => [e.sede, e.ubicacion].filter(Boolean).join(' › ') || null },
            { encabezado: 'Procesador / RAM', valor: (e) => [e.procesador?.replace(/\(R\)|\(TM\)|CPU|@.*$/g, '').replace(/\s+/g, ' ').trim(), e.ramGB ? `${e.ramGB} GB` : null].filter(Boolean).join(' · ') || null, secundaria: true },
            {
              encabezado: 'Estado', ordenar: (e) => e.estadoTecnico ?? '~',
              valor: (e) => e.origen === 'DETECTADO'
                ? <PuntoEstado tono="aviso" texto="Sin registrar" />
                : e.estadoTecnico ? <PuntoEstado tono={TONO[e.estadoTecnico] ?? 'neutro'} texto={et(e.estadoTecnico)} /> : null,
            },
            { encabezado: 'Último reporte', ordenar: (e) => e.ultimoReporte ?? '', valor: (e) => (e.ultimoReporte ? haceCuanto(e.ultimoReporte, ahora) : <span className="texto-terciario">Nunca</span>) },
          ]}
        />
    </>
  );
}
