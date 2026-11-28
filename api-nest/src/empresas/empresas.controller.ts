import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Post } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Actor } from '../auditoria/auditoria.service';
import { ActorActual, Roles } from '../identidad/decoradores';
import { gestor } from './gestor';
import { crearCliente, equiposDe, estado, listarInstalaciones, migrar, obtenerInstalacion, PRINCIPAL } from './instalaciones';

const recortar = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

class NuevaEmpresaDto {
  @Transform(recortar) @Matches(/^[a-z][a-z0-9-]{1,19}$/, { message: 'Código: minúsculas, números o guion (2 a 20), empezando con letra' }) codigo: string;
  @Transform(recortar) @IsString() @MinLength(2, { message: 'Escribe el nombre de la empresa' }) @MaxLength(160) empresa: string;
  @IsOptional() @IsInt() @Min(1024) @Max(65535) puerto?: number;
  @IsOptional() @Transform(recortar) @IsString() @MaxLength(120) servidor?: string;
  @IsOptional() @Transform(recortar) @Matches(/^[a-zA-Z0-9._-]{3,64}$/, { message: 'Usuario: 3 a 64 letras, números, punto o guion' }) admin?: string;
  @IsOptional() @Transform(recortar) @IsString() @MaxLength(120) adminNombre?: string;
}

/** Solo en la instalación principal: una instalación de cliente (SCANGP_ENV) no administra a las demás. */
function soloPrincipal() {
  if (process.env.SCANGP_ENV?.trim()) throw new NotFoundException();
}

function instalacion(codigo: string) {
  try {
    return obtenerInstalacion(codigo);
  } catch (e) {
    throw new NotFoundException((e as Error).message);
  }
}

/**
 * Administración → Empresas (superadministrador): todas las instalaciones de ScanGP de este servidor.
 * El superadministrador se asigna solo desde la consola (npm run superadmin).
 */
@Roles('SUPERADMIN')
@Controller('empresas')
export class EmpresasController {
  @Get()
  listar() {
    soloPrincipal();
    return Promise.all(listarInstalaciones().map(async (i) => {
      const e = await estado(i);
      const g = i.codigo === PRINCIPAL
        ? { gestion: 'ENCENDIDA' as const, autoinicio: true, error: null, desde: null }
        : gestor.estado(i, e.enLinea);
      return { ...e, gestion: g.gestion, autoinicio: g.autoinicio, errorGestion: g.error, encendidaDesde: g.desde };
    }));
  }

  @Post(':codigo/iniciar') @HttpCode(200)
  async iniciar(@Param('codigo') codigo: string) {
    soloPrincipal();
    instalacion(codigo);
    try { await gestor.iniciar(codigo); } catch (e) { throw new BadRequestException((e as Error).message); }
    return { ok: true };
  }

  @Post(':codigo/detener') @HttpCode(200)
  async detener(@Param('codigo') codigo: string) {
    soloPrincipal();
    instalacion(codigo);
    try { await gestor.detener(codigo); } catch (e) { throw new BadRequestException((e as Error).message); }
    return { ok: true };
  }

  @Post(':codigo/reiniciar') @HttpCode(200)
  async reiniciar(@Param('codigo') codigo: string) {
    soloPrincipal();
    instalacion(codigo);
    try { await gestor.reiniciar(codigo); } catch (e) { throw new BadRequestException((e as Error).message); }
    return { ok: true };
  }

  @Post()
  async crear(@Body() d: NuevaEmpresaDto) {
    soloPrincipal();
    try {
      const r = await crearCliente(d);
      // Queda encendida al instante: su web y su ScanGP funcionan sin tocar el servidor.
      let encendida = true;
      await gestor.iniciar(r.codigo).catch(() => { encendida = false; });
      return { codigo: r.codigo, empresa: r.empresa, puerto: r.puerto, base: r.base, admin: r.admin, passwordTemporal: r.temporal, encendida };
    } catch (e) {
      throw new BadRequestException((e as Error).message.split('\n')[0].slice(0, 300));
    }
  }

  @Get(':codigo/equipos')
  async equipos(@Param('codigo') codigo: string, @ActorActual() a: Actor) {
    soloPrincipal();
    try {
      return await equiposDe(instalacion(codigo), a.nombreUsuario ?? 'superadministrador');
    } catch (e) {
      if (e instanceof NotFoundException) throw e;
      throw new BadRequestException(`No se pudo leer la base de ${codigo}: ${(e as Error).message.slice(0, 200)}`);
    }
  }

  @Post(':codigo/migrar') @HttpCode(200)
  async migrar(@Param('codigo') codigo: string) {
    soloPrincipal();
    return { aplicadas: await migrar(instalacion(codigo).env) };
  }
}
