import { Controller, Get, NotFoundException, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Response } from 'express';
import { createHash } from 'crypto';
import { existsSync, promises as fs, readFileSync, statSync } from 'fs';
import { networkInterfaces } from 'os';
import * as path from 'path';
import { Publico, Roles } from '../identidad/decoradores';
import { ApiKeyGuard } from './api-key.guard';
import { RAIZ_API } from '../common/archivo-env';

const NOMBRE_DESCARGA = 'ScanGP.exe';

/**
 * Entrega ScanGP.exe ya configurado: se le agrega al final un bloque con la URL del servidor
 * y la clave, así el usuario solo hace doble clic.
 * Requiere sesión: la descarga contiene la API key, por eso solo ADMIN y TECNICO pueden descargarlo.
 */
@Controller('scangp')
export class ScanGpController {
  constructor(private readonly config: ConfigService) {}

  @Get('info')
  info() {
    const exe = this.rutaExe();
    const disponible = existsSync(exe);
    return {
      disponible,
      nombreArchivo: NOMBRE_DESCARGA,
      urlServidor: this.urlServidor(),
      tamanoBytes: disponible ? statSync(exe).size : null,
      actualizado: disponible ? statSync(exe).mtime.toISOString() : null,
    };
  }

  @Roles('ADMIN', 'TECNICO')
  @Get('descargar')
  async descargar(@Res() res: Response) {
    this.enviarExe(res, await this.exeConfigurado());
  }

  /**
   * Actualización automática (ScanGP 1.3+): cada ScanGP compara su programa con este y, si difiere, descarga
   * el nuevo con /actualizacion. Protegido con la clave de esta instalación, como el envío del inventario.
   * sha256 es del programa sin el bloque de configuración (igual en todas las empresas de una misma versión).
   */
  @Publico()
  @UseGuards(ApiKeyGuard)
  @Get('version')
  version() {
    const exe = this.rutaExe();
    if (!existsSync(exe)) throw new NotFoundException('ScanGP.exe no está compilado');
    const bytes = readFileSync(exe);
    const archivoVersion = exe.replace(/\.exe$/i, '.version.txt');
    return {
      sha256: createHash('sha256').update(bytes).digest('hex'),
      tamano: bytes.length,
      version: existsSync(archivoVersion) ? readFileSync(archivoVersion, 'utf8').trim() : null,
    };
  }

  @Publico()
  @UseGuards(ApiKeyGuard)
  @Get('actualizacion')
  async actualizacion(@Res() res: Response) {
    this.enviarExe(res, await this.exeConfigurado());
  }

  /** ScanGP.exe con la URL y la clave de esta instalación agregadas al final. */
  private async exeConfigurado() {
    const exe = this.rutaExe();
    if (!existsSync(exe)) {
      throw new NotFoundException('ScanGP.exe no está compilado. Ejecuta agente-windows/build.ps1');
    }
    const plantilla = await fs.readFile(exe);
    const ini = [`url=${this.urlServidor()}`, `apikey=${this.config.get<string>('API_KEY') ?? ''}`, 'timeout=30'].join('\n');
    const bloque = Buffer.from(
      `\r\n##SCANGP-CONFIG##${Buffer.from(ini, 'utf8').toString('base64')}##SCANGP-FIN##\r\n`,
      'ascii',
    );
    return Buffer.concat([plantilla, bloque]);
  }

  private enviarExe(res: Response, archivo: Buffer) {
    res.set({
      'Content-Type': 'application/vnd.microsoft.portable-executable',
      'Content-Disposition': `attachment; filename="${NOMBRE_DESCARGA}"`,
      'Content-Length': String(archivo.length),
      'Cache-Control': 'no-store',
    });
    res.send(archivo);
  }

  /** Relativa a api-nest (no al directorio de trabajo): igual en la API principal y en las de los clientes. */
  private rutaExe() {
    return path.resolve(RAIZ_API, this.config.get<string>('SCANGP_EXE') ?? '../agente-windows/dist/ScanGP.exe');
  }

  /** URL que usarán los equipos para enviar su inventario. */
  private urlServidor() {
    const configurada = this.config.get<string>('SCANGP_URL_SERVIDOR');
    if (configurada) return configurada;
    const puerto = this.config.get<string>('PORT') ?? '3000';
    return `http://${ipLocal()}:${puerto}/api/inventario`;
  }
}

/** IP de la red local de este servidor (prefiere 192.168.x / 10.x sobre adaptadores virtuales). */
function ipLocal(): string {
  const ips = Object.entries(networkInterfaces())
    .filter(([nombre]) => !/vethernet|virtual|vmware|vbox|hyper-v|wsl|docker|loopback/i.test(nombre))
    .flatMap(([, lista]) => lista ?? [])
    .filter((i) => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
    .map((i) => i.address);
  return (
    ips.find((ip) => ip.startsWith('192.168.')) ??
    ips.find((ip) => ip.startsWith('10.')) ??
    ips[0] ??
    'localhost'
  );
}
