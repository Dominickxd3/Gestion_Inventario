import { erroresInventario } from './validacion';
import inventarioReal from '../../test/fixtures/inventario-scangp-1.1.json';

describe('erroresInventario', () => {
  it('acepta un inventario real de ScanGP 1.1 (anonimizado)', () => {
    expect(erroresInventario(inventarioReal)).toEqual([]);
  });

  it('acepta campos desconocidos (versiones futuras del detector) y secciones nulas (lecturas fallidas)', () => {
    expect(erroresInventario({ ...inventarioReal, seccionNueva: { x: 1 }, bateria: null, monitores: null })).toEqual([]);
  });

  it('exige equipo.nombreEquipo', () => {
    expect(erroresInventario({ equipo: {} })).toContain('equipo.nombreEquipo es obligatorio');
    expect(erroresInventario({ equipo: { nombreEquipo: '   ' } })).toContain('equipo.nombreEquipo es obligatorio');
    expect(erroresInventario({})).toContain('Falta la sección "equipo"');
  });

  it('rechaza tipos incorrectos', () => {
    const e = erroresInventario({ equipo: { nombreEquipo: 'PC', uuid: 5 }, discos: {}, memoria: [], software: ['x'] });
    expect(e).toEqual(
      expect.arrayContaining([
        'equipo.uuid debe ser texto',
        '"discos" debe ser una lista',
        '"memoria" debe ser un objeto',
        '"software" solo admite objetos',
      ]),
    );
  });

  it('acepta la declaración de ScanGP 1.2 (sede, oficina y persona) o su ausencia', () => {
    const id = '01a21d7a-7751-7291-b05c-489b3b4408b0';
    expect(erroresInventario({ ...inventarioReal, declarado: { sedeId: id, ubicacionId: null, personaId: id } })).toEqual([]);
    expect(erroresInventario({ ...inventarioReal, declarado: { sedeId: id, personaNombre: 'Ana Pérez' } })).toEqual([]);
    expect(erroresInventario({ ...inventarioReal, declarado: null })).toEqual([]);
  });

  it('rechaza una declaración con identificadores o nombres inválidos', () => {
    expect(erroresInventario({ ...inventarioReal, declarado: 'Lima' })).toEqual(['"declarado" debe ser un objeto']);
    expect(erroresInventario({ ...inventarioReal, declarado: { personaId: "1' OR 1=1" } })).toEqual(['declarado.personaId debe ser un identificador válido']);
    expect(erroresInventario({ ...inventarioReal, declarado: { personaNombre: 'x'.repeat(161) } })).toEqual(['declarado.personaNombre debe ser texto de hasta 160 caracteres']);
  });

  it('rechaza cuerpos que no son objeto', () => {
    expect(erroresInventario(null)).toEqual(['El cuerpo debe ser un objeto JSON']);
    expect(erroresInventario([])).toEqual(['El cuerpo debe ser un objeto JSON']);
  });
});
