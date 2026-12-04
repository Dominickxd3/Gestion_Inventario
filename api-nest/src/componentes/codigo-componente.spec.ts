import { NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { formatearCodigoComponente, siguienteCodigoComponente } from './codigo-componente';

describe('formatearCodigoComponente', () => {
  it('une el prefijo del tipo con un correlativo de 5 dígitos', () => {
    expect(formatearCodigoComponente('RAM', 1)).toBe('RAM00001');
    expect(formatearCodigoComponente('DIS', 42)).toBe('DIS00042');
    expect(formatearCodigoComponente('MON', 99999)).toBe('MON99999');
  });

  it('no trunca el número cuando supera los dígitos mínimos', () => {
    expect(formatearCodigoComponente('RAM', 123456)).toBe('RAM123456');
  });

  it.each(['', 'R', 'RAMMEM', 'ram', 'R4M', 'DI-'])('rechaza el prefijo inválido «%s»', (prefijo) => {
    expect(() => formatearCodigoComponente(prefijo, 1)).toThrow('Prefijo de componente inválido');
  });

  it.each([0, -1, 1.5, Number.NaN])('rechaza el correlativo inválido %p', (numero) => {
    expect(() => formatearCodigoComponente('RAM', numero)).toThrow('Correlativo de componente inválido');
  });
});

describe('siguienteCodigoComponente', () => {
  const emCon = (filas: unknown[]) => ({ query: jest.fn().mockResolvedValue(filas) }) as unknown as EntityManager & { query: jest.Mock };

  it('incrementa el contador del tipo y devuelve el código formateado', async () => {
    const em = emCon([{ prefijo: 'RAM', numero: 7 }]);
    await expect(siguienteCodigoComponente(em, 'id-ram')).resolves.toBe('RAM00007');
    const [sql, parametros] = em.query.mock.calls[0];
    expect(sql).toMatch(/UPDATE \[itam\]\.\[tipo_componente\] SET \[ultimo_numero\] = \[ultimo_numero\] \+ 1/);
    expect(sql).toMatch(/OUTPUT inserted\.\[prefijo_codigo\]/);
    expect(parametros).toEqual(['id-ram']);
  });

  it('falla con 404 si el tipo no existe', async () => {
    await expect(siguienteCodigoComponente(emCon([]), 'no-existe')).rejects.toBeInstanceOf(NotFoundException);
  });
});
