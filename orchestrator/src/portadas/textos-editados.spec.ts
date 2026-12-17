import { SlotTemplate } from './template-registry';
import {
  aplicarEdiciones,
  reconciliarPorNota,
  validarCampos,
  filtrarCamposValidos,
  TextoEditadoPlano,
} from './textos-editados';

const SLOT: SlotTemplate = {
  posicion: 3,
  zona: 'central',
  foto: true,
  presupuestos: { titulo: [54, 66] },
  estructuras: { cuerpo: { cantidad: 2, chars: [193, 215] } },
};

// El slot con el que se validó la edición ya no es necesariamente el que la
// nota ocupa al armar la portada.
const SLOT_ANGOSTO: SlotTemplate = {
  posicion: 2,
  zona: 'secundaria',
  foto: false,
  presupuestos: { titulo: [10, 20], extracto: [5, 200] },
  estructuras: {},
};

describe('aplicarEdiciones', () => {
  it('el campo editado pisa al de la IA y los demás quedan intactos', () => {
    const ia = { titulo: 'Titular de la IA', cuerpo: ['uno', 'dos'], chip: 'LOCAL' };
    const edicion: TextoEditadoPlano = {
      posicion: 3,
      notaPrensaId: 'n1',
      campos: { titulo: 'Titular corregido a mano' },
    };

    expect(aplicarEdiciones(ia, edicion)).toEqual({
      titulo: 'Titular corregido a mano',
      cuerpo: ['uno', 'dos'],
      chip: 'LOCAL',
    });
  });

  it('sin edición devuelve los textos de la IA tal cual', () => {
    const ia = { titulo: 'Titular de la IA' };
    expect(aplicarEdiciones(ia, undefined)).toEqual(ia);
  });
});

describe('reconciliarPorNota', () => {
  const edicion = (notaPrensaId: string, posicion: number): TextoEditadoPlano => ({
    posicion,
    notaPrensaId,
    campos: { titulo: `texto de ${notaPrensaId}` },
  });

  it('la nota que salió de la edición pierde su texto editado', () => {
    const salida = reconciliarPorNota(
      [edicion('n1', 1)],
      [{ posicion: 1, notaPrensaId: 'n2' }],
    );
    expect(salida).toEqual([]);
  });

  // El intercambio de dos espacios conserva las DOS notas: sus textos las
  // acompañan al lugar nuevo. Borrarlas acá era el error de la primera
  // versión del diseño.
  it('un intercambio mueve los textos con sus notas, no los borra', () => {
    const salida = reconciliarPorNota(
      [edicion('n1', 1), edicion('n2', 2)],
      [
        { posicion: 1, notaPrensaId: 'n2' },
        { posicion: 2, notaPrensaId: 'n1' },
      ],
    );

    expect(salida).toEqual([
      { posicion: 2, notaPrensaId: 'n1', campos: { titulo: 'texto de n1' } },
      { posicion: 1, notaPrensaId: 'n2', campos: { titulo: 'texto de n2' } },
    ]);
  });

  it('un espacio que quedó vacío no conserva texto editado', () => {
    const salida = reconciliarPorNota([edicion('n1', 1)], [{ posicion: 1, notaPrensaId: null }]);
    expect(salida).toEqual([]);
  });
});

describe('validarCampos', () => {
  it('acepta un texto dentro del máximo', () => {
    expect(validarCampos({ titulo: 'a'.repeat(60) }, SLOT)).toEqual([]);
  });

  it('acepta un texto más corto que el mínimo: el mínimo no se exige', () => {
    expect(validarCampos({ titulo: 'Corto' }, SLOT)).toEqual([]);
  });

  it('rechaza el que se pasa del máximo, con el largo y el máximo en el mensaje', () => {
    const errores = validarCampos({ titulo: 'a'.repeat(70) }, SLOT);
    expect(errores).toHaveLength(1);
    expect(errores[0].clave).toBe('titulo');
    expect(errores[0].motivo).toContain('70');
    expect(errores[0].motivo).toContain('66');
  });

  it('rechaza una clave que no es campo de este espacio', () => {
    expect(validarCampos({ inventado: 'x' }, SLOT)).toHaveLength(1);
  });

  it('rechaza un texto donde el template pide una lista', () => {
    expect(validarCampos({ cuerpo: 'un solo párrafo' }, SLOT)).toHaveLength(1);
  });

  it('rechaza una lista con una cantidad de textos distinta a la del template', () => {
    expect(validarCampos({ cuerpo: ['solo uno'] }, SLOT)).toHaveLength(1);
  });

  it('valida el máximo de CADA texto de la lista', () => {
    const errores = validarCampos({ cuerpo: ['ok', 'a'.repeat(300)] }, SLOT);
    expect(errores).toHaveLength(1);
    expect(errores[0].motivo).toContain('300');
  });

  it('null es válido: devuelve el campo a la IA', () => {
    expect(validarCampos({ titulo: null }, SLOT)).toEqual([]);
  });

  it('null sobre una clave inexistente sigue siendo un error', () => {
    expect(validarCampos({ inventado: null }, SLOT)).toHaveLength(1);
  });

  // `valor` llega tipado `string | string[]`, pero el DTO solo exige
  // `@IsObject()` — nadie valida los VALORES del objeto. Un número o un
  // objeto se cuelan silenciosos por `(valor).length > max` (`undefined >
  // max` es `false`) si la rama escalar no chequea el tipo, igual que ya
  // hace la rama de estructuras para cada texto de la lista.
  it('rechaza un número como valor escalar (se colaba: (42).length es undefined)', () => {
    const errores = validarCampos({ titulo: 42 as unknown as string }, SLOT);
    expect(errores).toHaveLength(1);
    expect(errores[0].clave).toBe('titulo');
  });

  it('rechaza un objeto como valor escalar (se imprimía "[object Object]")', () => {
    const errores = validarCampos({ titulo: {} as unknown as string }, SLOT);
    expect(errores).toHaveLength(1);
    expect(errores[0].clave).toBe('titulo');
  });
});

describe('filtrarCamposValidos', () => {
  it('descarta solo la clave que no entra en el slot destino, conserva el resto', () => {
    const campos = {
      titulo: 'a'.repeat(20), // válido en SLOT (max 66), inválido en SLOT_ANGOSTO (max 20 exacto... probemos más largo)
      extracto: 'Extracto corregido a mano',
    };
    // "titulo" a propósito se pasa del máximo de SLOT_ANGOSTO (20).
    const camposConTituloLargo = { ...campos, titulo: 'a'.repeat(66) };

    expect(filtrarCamposValidos(camposConTituloLargo, SLOT_ANGOSTO)).toEqual({
      extracto: 'Extracto corregido a mano',
    });
  });

  it('con todo dentro del presupuesto no descarta nada', () => {
    const campos = { titulo: 'Corto', extracto: 'También corto' };
    expect(filtrarCamposValidos(campos, SLOT_ANGOSTO)).toEqual(campos);
  });

  it('también descarta una clave que no es campo de ESE slot (ej. chip en un slot sin chip)', () => {
    const campos = { titulo: 'Corto', chip: 'LOCAL' };
    expect(filtrarCamposValidos(campos, SLOT_ANGOSTO)).toEqual({ titulo: 'Corto' });
  });
});
