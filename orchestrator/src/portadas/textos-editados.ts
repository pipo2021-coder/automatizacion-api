import { SlotTemplate } from './template-registry';

// Un campo de portada es un texto, o una lista de textos cuando el template lo
// declara como `estructuras` (los párrafos de un bloque).
export type CampoEditado = string | string[];

// La edición manual de UN espacio, ya fuera de Mongo (ids como string).
export interface TextoEditadoPlano {
  posicion: number;
  notaPrensaId: string;
  campos: Record<string, CampoEditado>;
}

export interface ErrorDeCampo {
  clave: string;
  motivo: string;
}

// El override gana sobre lo que redactó la IA, campo por campo: lo que el
// editor no tocó sigue viniendo de la IA. Se aplica en el render, NO se cachea
// (ver §4 y §5 del diseño: `portada_textos` es global a todas las ediciones y
// medios, y lo borra cualquier bump de VERSION_AJUSTE).
export function aplicarEdiciones(
  textosIa: Record<string, unknown>,
  edicion: TextoEditadoPlano | undefined,
): Record<string, unknown> {
  if (!edicion) return textosIa;
  return { ...textosIa, ...edicion.campos };
}

// La entrada sigue a la NOTA, no a la posición. `posicion` es un dato derivado:
// se recalcula desde la ocupación actual de los espacios. Con esta única regla
// salen los cuatro casos del tablero — la nota se fue (se borra), entró otra
// (no tiene edición, va la IA), se intercambiaron dos (cada texto acompaña a su
// nota), se reordenó (igual que el intercambio).
export function reconciliarPorNota(
  ediciones: TextoEditadoPlano[],
  ocupacion: Array<{ posicion: number; notaPrensaId: string | null }>,
): TextoEditadoPlano[] {
  const posicionDe = new Map<string, number>();
  for (const { posicion, notaPrensaId } of ocupacion) {
    if (notaPrensaId) posicionDe.set(notaPrensaId, posicion);
  }

  const vigentes: TextoEditadoPlano[] = [];
  for (const edicion of ediciones) {
    const posicion = posicionDe.get(edicion.notaPrensaId);
    if (posicion === undefined) continue; // la nota ya no está en la edición
    vigentes.push({ ...edicion, posicion });
  }
  return vigentes;
}

// Único punto que decide si un VALOR ESCALAR (nunca la lista completa) entra
// en su presupuesto de caracteres — lo usan tanto el campo suelto como cada
// texto de una estructura, para que las dos ramas de `validarCampos` no
// puedan volver a divergir en qué chequean. Bug real que esto cierra: la
// rama de estructuras validaba `typeof texto !== 'string'` antes de medir el
// largo, la rama escalar no — un número o un objeto pasaban de largo
// ((42).length es undefined, undefined > max es false) y se imprimían tal
// cual en la portada.
function errorDeTextoEscalar(valor: unknown, max: number): string | null {
  if (typeof valor !== 'string') return 'no es texto';
  if (valor.length > max) return `tiene ${valor.length} caracteres y el máximo es ${max}`;
  return null;
}

// El máximo es DURO (§3.2 del diseño: el sobrante lo corta el overflow:hidden
// del HTML, invisible para cualquier control de largo). El mínimo NO se exige:
// el editor puede querer algo más corto, y corto y completo siempre le ganó a
// largo y cortado.
export function validarCampos(
  campos: Record<string, CampoEditado | null>,
  slot: SlotTemplate,
): ErrorDeCampo[] {
  const errores: ErrorDeCampo[] = [];

  for (const [clave, valor] of Object.entries(campos)) {
    const estructura = slot.estructuras[clave];
    const presupuesto = slot.presupuestos[clave];

    if (!estructura && !presupuesto) {
      errores.push({ clave, motivo: `"${clave}" no es un campo de este espacio` });
      continue;
    }
    // null borra la edición de ese campo y lo devuelve a la IA: no hay nada
    // que medir, pero la clave tiene que existir igual.
    if (valor === null) continue;

    if (estructura) {
      if (!Array.isArray(valor)) {
        errores.push({
          clave,
          motivo: `"${clave}" es una lista de ${estructura.cantidad} textos, no un texto suelto`,
        });
        continue;
      }
      if (valor.length !== estructura.cantidad) {
        errores.push({
          clave,
          motivo: `"${clave}" necesita exactamente ${estructura.cantidad} textos y llegaron ${valor.length}`,
        });
        continue;
      }
      const max = estructura.chars[1];
      valor.forEach((texto, indice) => {
        const error = errorDeTextoEscalar(texto, max);
        if (error) errores.push({ clave, motivo: `el texto ${indice + 1} de "${clave}" ${error}` });
      });
      continue;
    }

    if (Array.isArray(valor)) {
      errores.push({ clave, motivo: `"${clave}" es un texto, no una lista` });
      continue;
    }
    const max = presupuesto[1];
    const error = errorDeTextoEscalar(valor, max);
    if (error) errores.push({ clave, motivo: `"${clave}" ${error}` });
  }

  return errores;
}

// La entrada sigue a la NOTA (`reconciliarPorNota`), pero el PRESUPUESTO de
// cada campo es del SLOT — y una nota puede terminar en un slot con un
// presupuesto distinto del que tenía cuando se validó la edición (un
// intercambio manual, o un reordenamiento automático que ni siquiera pasa
// por `aplicarAccion`). Se descartan SOLO las claves que ya no entran en el
// slot destino — no la entrada entera — para que el resto de lo editado a
// mano siga vigente. `validarCampos` ya marca como error las claves que ni
// siquiera son un campo de ESTE slot (ej. un `chip` editado en un slot sin
// `chip`), así que también caen solas acá.
export function filtrarCamposValidos(
  campos: Record<string, CampoEditado>,
  slot: SlotTemplate,
): Record<string, CampoEditado> {
  const clavesConError = new Set(validarCampos(campos, slot).map((e) => e.clave));
  return Object.fromEntries(
    Object.entries(campos).filter(([clave]) => !clavesConError.has(clave)),
  );
}
