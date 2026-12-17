// El ValidationPipe global (`transform: true`) instancia cada clase de DTO
// con TODAS sus propiedades declaradas como keys PROPIAS del objeto — un
// optional que el cliente no mandó no queda ausente, queda presente con
// valor `undefined` (comprobado con un boot real del pipe contra
// DocumentoCapasDto: un `titulo` mínimo llega con 13 keys en `undefined`,
// y un `{modo:'solido'}` de relleno llega con `alfa`/`angulo`/`stops` en
// `undefined`). Mongoose no las descarta al escribir un campo `Mixed`
// (`overlay.capas`, ver capas.service.ts), y el driver de MongoDB
// serializa `undefined` como `null` (`ignoreUndefined` no está seteado en
// la conexión). El resultado: cada save persiste `null` donde el cliente
// no mandó nada.
//
// Esta función limpia esas keys ANTES de que lleguen a Mongo — recursiva,
// porque el problema anida (`relleno.stops[].alfa`, `efectos.sombra`).
// No usa JSON.stringify/parse (que también borra `undefined`, es la razón
// por la que el bug es invisible en la respuesta HTTP) porque eso además
// destruye `Date`, y aunque `Capa` no lleva fechas hoy, una función de
// limpieza genérica no debería asumirlo.
export function limpiarUndefinedProfundo<T>(valor: T): T {
  if (Array.isArray(valor)) {
    return valor.map((elemento) => limpiarUndefinedProfundo(elemento)) as unknown as T;
  }
  if (valor instanceof Date) {
    return valor;
  }
  if (valor !== null && typeof valor === 'object') {
    const limpio: Record<string, unknown> = {};
    for (const [clave, valorDeClave] of Object.entries(valor as Record<string, unknown>)) {
      if (valorDeClave === undefined) continue;
      limpio[clave] = limpiarUndefinedProfundo(valorDeClave);
    }
    return limpio as T;
  }
  return valor;
}
