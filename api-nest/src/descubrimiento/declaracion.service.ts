import { Controller, Get, Injectable, Query, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, IsNull } from 'typeorm';
import { Activo } from '../activos/activo.entity';
import { ActivosService } from '../activos/activos.service';
import { Asignacion } from '../asignaciones/asignacion.entity';
import { AsignacionesService } from '../asignaciones/asignaciones.service';
import { Actor, mismoId } from '../common/dominio';
import { Publico } from '../identidad/decoradores';
import { Persona, Sede, Ubicacion } from '../organizacion/organizacion.entities';
import { ApiKeyGuard } from './api-key.guard';
import { Discrepancia, type TipoDiscrepancia } from './descubrimiento.entities';
import type { DeclaracionEquipo } from './inventario.types';

const SCANGP: Actor = { id: null, nombreUsuario: 'ScanGP', ip: null };
/** Lugares donde se usa un equipo. Almacenes, talleres y proveedores no se ofrecen en ScanGP. */
const TIPOS_UBICACION_USO = ['PUESTO', 'OTRO'] as const;
/** Ubicación que se crea en la sede cuando la persona elige la sede pero no la oficina. */
export const UBICACION_GENERAL = 'General';

const RESPONSABLE: TipoDiscrepancia[] = ['RESPONSABLE_DISTINTO', 'RESPONSABLE_DESCONOCIDO'];

/** Minúsculas, sin tildes y con un solo espacio: "  José  PÉREZ" → "jose perez". */
export const normalizarNombre = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const escaparLike = (s: string) => s.replace(/[[%_]/g, (c) => `[${c}]`);

type Abrir = (tipo: TipoDiscrepancia, clave: string, descripcion: string, detalle: Record<string, unknown>) => Promise<void>;
type Cerrar = (filtro: (d: Discrepancia) => boolean, motivo: string) => Promise<void>;

/**
 * Lo que la persona indica en ScanGP (sede, oficina y quién usa el equipo).
 * Se aplica solo cuando no pisa nada registrado; si choca con lo registrado, queda como discrepancia para TI.
 */
@Injectable()
export class DeclaracionService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly activos: ActivosService,
    private readonly asignaciones: AsignacionesService,
  ) {}

  /** Sedes activas con sus oficinas o puestos, para las listas de ScanGP. */
  async opciones() {
    const [sedes, ubicaciones] = await Promise.all([
      this.db.getRepository(Sede).find({ where: { activo: true }, order: { nombre: 'ASC' } }),
      this.db.getRepository(Ubicacion).find({ where: { activo: true, tipo: In([...TIPOS_UBICACION_USO]) }, order: { nombre: 'ASC' } }),
    ]);
    return {
      sedes: sedes.map((s) => ({
        id: s.id,
        nombre: s.nombre,
        ubicaciones: ubicaciones
          .filter((u) => mismoId(u.sedeId, s.id) && u.nombre !== UBICACION_GENERAL)
          .map((u) => ({ id: u.id, nombre: u.nombre })),
      })),
    };
  }

  /**
   * Búsqueda de trabajadores para ScanGP: exige 3 letras y devuelve como mucho 8 nombres,
   * para que la clave del detector no sirva para descargar la lista completa.
   */
  async buscarPersonas(q: string | undefined) {
    const palabras = normalizarNombre(q ?? '').split(' ').filter(Boolean).slice(0, 4);
    if (palabras.join('').length < 3) return [];
    const qb = this.db.getRepository(Persona).createQueryBuilder('p')
      .leftJoinAndSelect('p.area', 'a')
      .where('p.activo = 1')
      .orderBy('p.nombre', 'ASC')
      .take(8);
    // La intercalación de la base (CI_AI) ya ignora mayúsculas y tildes.
    palabras.forEach((w, i) => qb.andWhere(`p.nombre LIKE :w${i}`, { [`w${i}`]: `%${escaparLike(w)}%` }));
    return (await qb.getMany()).map((p) => ({ id: p.id, nombre: p.nombre, area: p.area?.nombre ?? null }));
  }

  /** Aplica la declaración de un escaneo. Va en su propia transacción: si falla, el escaneo ya quedó guardado. */
  async aplicar(activoId: string, dispositivoId: string, escaneoId: string, decl: DeclaracionEquipo | null | undefined) {
    if (!decl) return;
    await this.db.transaction(async (em) => {
      const activo = await em.findOneBy(Activo, { id: activoId });
      if (!activo || activo.cicloVida === 'DADO_DE_BAJA') return;

      const pendientes = await em.findBy(Discrepancia, { activoId, estado: 'PENDIENTE' });
      const rechazadas = new Set((await em.findBy(Discrepancia, { activoId, estado: 'RECHAZADA' })).map((d) => `${d.tipo}|${d.clave}`));
      const abrir: Abrir = async (tipo, clave, descripcion, detalle) => {
        if (pendientes.some((d) => d.estado === 'PENDIENTE' && d.tipo === tipo && d.clave === clave) || rechazadas.has(`${tipo}|${clave}`)) return;
        const d = em.create(Discrepancia, {
          activoId, dispositivoId, escaneoId, tipo, clave, descripcion: descripcion.slice(0, 500), detalle,
          estado: 'PENDIENTE', resueltaEn: null, resueltaPor: null, resolucion: null, creadoPor: null,
        });
        await em.save(d);
        pendientes.push(d);
      };
      const cerrar: Cerrar = async (filtro, motivo) => {
        for (const d of pendientes.filter((x) => x.estado === 'PENDIENTE' && filtro(x))) {
          Object.assign(d, { estado: 'RESUELTA_AUTO', resueltaEn: new Date(), resueltaPor: 'ScanGP', resolucion: motivo });
          await em.save(d);
        }
      };

      await this.aplicarUbicacion(em, activo, decl, abrir, cerrar);
      await this.aplicarResponsable(em, activo, decl, abrir, cerrar);
    });
  }

  private async aplicarUbicacion(em: EntityManager, activo: Activo, decl: DeclaracionEquipo, abrir: Abrir, cerrar: Cerrar) {
    const esUbicacion = (d: Discrepancia) => d.tipo === 'UBICACION_DISTINTA';
    let destino: Ubicacion | null = null;

    if (decl.ubicacionId) {
      const u = await em.findOne(Ubicacion, { where: { id: decl.ubicacionId }, relations: { sede: true } });
      if (u?.activo && u.sede?.activo && (TIPOS_UBICACION_USO as readonly string[]).includes(u.tipo)) destino = u;
    }
    if (!destino && decl.sedeId) {
      const sede = await em.findOneBy(Sede, { id: decl.sedeId });
      if (!sede?.activo) return;
      // Si ya está registrado en una oficina de esa sede, ese dato es más preciso que "la sede".
      if (activo.ubicacionId) {
        const actual = await em.findOneBy(Ubicacion, { id: activo.ubicacionId });
        if (actual && mismoId(actual.sedeId, sede.id)) return cerrar(esUbicacion, 'La ubicación registrada ya está en la sede indicada');
      }
      destino = await this.ubicacionGeneral(em, sede);
    }
    if (!destino) return;

    if (!activo.ubicacionId) {
      await this.activos.transferirUbicacion(SCANGP, activo.id, destino.id, 'Indicado por la persona en ScanGP', em);
      activo.ubicacionId = destino.id;
      return cerrar(esUbicacion, 'Ubicación registrada desde ScanGP');
    }
    if (mismoId(activo.ubicacionId, destino.id)) return cerrar(esUbicacion, 'La ubicación indicada coincide con la registrada');

    const actual = await em.findOne(Ubicacion, { where: { id: activo.ubicacionId }, relations: { sede: true } });
    const textoActual = actual ? `${actual.sede?.nombre} › ${actual.nombre}` : 'otra ubicación';
    const textoDestino = `${destino.sede?.nombre ?? ''} › ${destino.nombre}`;
    const clave = `UBICACION:${destino.id.toLowerCase()}`;
    await cerrar((d) => esUbicacion(d) && d.clave !== clave, 'En ScanGP se indicó otra ubicación');
    await abrir('UBICACION_DISTINTA', clave, `Registrado en ${textoActual}, pero en ScanGP se indicó ${textoDestino}`, {
      ubicacionId: destino.id, ubicacion: textoDestino, registrada: textoActual,
    });
  }

  /** "Sede › General": se crea la primera vez que alguien elige solo la sede. */
  private async ubicacionGeneral(em: EntityManager, sede: Sede) {
    const existente = await em.findOne(Ubicacion, { where: { sedeId: sede.id, nombre: UBICACION_GENERAL }, relations: { sede: true } });
    if (existente) return existente;
    const u = em.create(Ubicacion, { nombre: UBICACION_GENERAL, tipo: 'OTRO', sedeId: sede.id, areaId: null, activo: true, creadoPor: null });
    await em.save(u);
    u.sede = sede;
    return u;
  }

  private async aplicarResponsable(em: EntityManager, activo: Activo, decl: DeclaracionEquipo, abrir: Abrir, cerrar: Cerrar) {
    const esResponsable = (d: Discrepancia) => RESPONSABLE.includes(d.tipo);
    const asignacion = await em.findOne(Asignacion, { where: { activoId: activo.id, hasta: IsNull() }, relations: { persona: true, area: true } });
    const registrado = asignacion ? (asignacion.persona?.nombre ?? asignacion.area?.nombre ?? '—') : null;

    let persona: Persona | null = null;
    if (decl.personaId) {
      persona = await em.findOneBy(Persona, { id: decl.personaId, activo: true });
    } else if (decl.personaNombre?.trim()) {
      const nombre = decl.personaNombre.trim().replace(/\s+/g, ' ').slice(0, 160);
      if (asignacion?.persona && normalizarNombre(asignacion.persona.nombre) === normalizarNombre(nombre)) {
        return cerrar(esResponsable, 'La persona indicada ya es la responsable');
      }
      // Si el nombre escrito coincide exactamente con un único trabajador, se toma como elegido de la lista.
      const iguales = await em.findBy(Persona, { nombre, activo: true });
      if (iguales.length === 1) persona = iguales[0];
      else {
        const clave = `NOMBRE:${normalizarNombre(nombre)}`.slice(0, 200);
        await cerrar((d) => esResponsable(d) && d.clave !== clave, 'En ScanGP se indicó otra persona');
        return abrir('RESPONSABLE_DESCONOCIDO', clave, `En ScanGP se identificó «${nombre}», que no está registrado como trabajador${registrado ? ` (asignado a ${registrado})` : ''}`, {
          nombre, registrado,
        });
      }
    }
    if (!persona) return;

    if (!asignacion) {
      if (activo.cicloVida !== 'EN_SERVICIO') return;
      const [{ abiertas }] = await em.query(
        `SELECT COUNT(*) AS abiertas FROM [itam].[orden_mantenimiento] WHERE activo_id = @0 AND estado IN ('ABIERTA', 'EN_CURSO', 'EN_ESPERA')`, [activo.id],
      );
      if (abiertas > 0) return;
      await this.asignaciones.asignar(SCANGP, {
        activoId: activo.id, tipo: 'PERMANENTE', personaId: persona.id,
        observaciones: 'Asignado automáticamente: la persona se identificó en ScanGP',
      }, em);
      return cerrar(esResponsable, 'Asignado desde ScanGP');
    }
    if (mismoId(asignacion.personaId, persona.id)) return cerrar(esResponsable, 'La persona indicada ya es la responsable');

    const clave = `PERSONA:${persona.id.toLowerCase()}`;
    await cerrar((d) => esResponsable(d) && d.clave !== clave, 'En ScanGP se indicó otra persona');
    await abrir('RESPONSABLE_DISTINTO', clave, `Asignado a ${registrado}, pero en ScanGP se identificó ${persona.nombre}`, {
      personaId: persona.id, persona: persona.nombre, registrado,
    });
  }
}

/** Listas que muestra ScanGP. Sin sesión, protegidas con la misma clave que el envío del inventario. */
@Publico()
@UseGuards(ApiKeyGuard)
@Controller('inventario')
export class DeclaracionController {
  constructor(private readonly declaracion: DeclaracionService) {}

  @Get('opciones') opciones() {
    return this.declaracion.opciones();
  }

  @Get('personas') personas(@Query('q') q?: string) {
    return this.declaracion.buscarPersonas(q);
  }
}
