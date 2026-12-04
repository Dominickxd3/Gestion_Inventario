import { NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

/** Dígitos mínimos del correlativo: RAM00001. Con más de 99.999 piezas de un tipo, el número crece sin truncarse. */
export const DIGITOS_CODIGO_COMPONENTE = 5;

/** Une prefijo y correlativo: ('RAM', 1) → 'RAM00001'. */
export function formatearCodigoComponente(prefijo: string, numero: number, digitos = DIGITOS_CODIGO_COMPONENTE): string {
  if (!/^[A-Z]{2,5}$/.test(prefijo)) throw new Error(`Prefijo de componente inválido: «${prefijo}»`);
  if (!Number.isInteger(numero) || numero < 1) throw new Error(`Correlativo de componente inválido: ${numero}`);
  return `${prefijo}${String(numero).padStart(digitos, '0')}`;
}

/**
 * Siguiente código para un tipo de componente (RAM00001, DIS00001…).
 * El UPDATE … OUTPUT incrementa y lee el contador en una sola sentencia y bloquea la fila del tipo
 * hasta el fin de la transacción: dos altas simultáneas nunca obtienen el mismo número.
 */
export async function siguienteCodigoComponente(em: EntityManager, tipoComponenteId: string): Promise<string> {
  const filas: { prefijo: string; numero: number }[] = await em.query(
    `UPDATE [itam].[tipo_componente] SET [ultimo_numero] = [ultimo_numero] + 1
     OUTPUT inserted.[prefijo_codigo] AS prefijo, inserted.[ultimo_numero] AS numero
     WHERE [id] = @0`,
    [tipoComponenteId],
  );
  if (!filas.length) throw new NotFoundException('Tipo de componente no encontrado');
  return formatearCodigoComponente(filas[0].prefijo, Number(filas[0].numero));
}
