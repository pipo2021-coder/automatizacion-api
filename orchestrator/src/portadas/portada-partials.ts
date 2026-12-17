// Partials de Handlebars compartidos por los 20 templates de portada.
//
// Por qué un partial y no una copia en cada `.hbs`: la franja de servicio la
// pide el documento editorial para TODOS los medios con la misma información
// (dólar con su fuente y su fecha, UFV cuando la coyuntura la pide, y el
// pronóstico SEMANAL de la región del medio). Veinte copias del mismo bloque
// significa que el próximo cambio —agregar el índice UV, cambiar el formato de
// la fecha— hay que hacerlo veinte veces y con diecinueve chances de que uno
// quede distinto.
//
// El markup no trae colores ni tipografías: solo estructura y clases
// (`serv-*`). Cada template las pinta con SU identidad en su propio <style>,
// que es lo que el documento protege ("cada medio conserva su tono"). Lo que sí
// trae es el layout mínimo (flex, tamaños relativos), para que un template que
// solo ponga `{{> servicio}}` sin escribir una sola regla propia salga legible
// y no roto.

// Alto declarado de la franja, en px. Es lo que hay que descontarle al cuerpo
// de la portada: la hoja A4 son 1123px exactos y lo que sobra lo corta el
// navegador sin avisar.
export const ALTO_FRANJA_SERVICIO = 34;

const CSS_SERVICIO = `
<style>
  /* flex-shrink:0 no es decorativo: casi todas las hojas son un flex column, y
     sin esto la franja es lo primero que el navegador achica cuando el
     contenido aprieta — la tira del clima sale cortada por la mitad y el alto
     total sigue midiendo 1123, así que ninguna medición lo detecta. */
  .serv { display:flex; align-items:center; justify-content:space-between; gap:10px;
    box-sizing:border-box; height:${ALTO_FRANJA_SERVICIO}px; flex-shrink:0; padding:0 14px;
    overflow:hidden; font-size:8.5px; line-height:1.15; letter-spacing:0.2px; }
  .serv-datos, .serv-clima { display:flex; align-items:center; gap:9px; white-space:nowrap; }
  .serv-datos b, .serv-clima b { font-weight:800; letter-spacing:0.6px; }
  .serv-dato { display:flex; align-items:baseline; gap:3px; }
  /* La fuente y la fecha del dólar van más chicas: el documento las pide
     visibles, no compitiendo con la cifra. */
  .serv-fuente { font-size:7px; opacity:0.75; font-style:normal; }
  .serv-dia { display:flex; flex-direction:column; align-items:center; line-height:1.05; }
  .serv-dia .serv-temp { font-weight:700; }
  .serv-dia .serv-estado { font-size:6.5px; opacity:0.75; }
  .serv-sep { opacity:0.45; }
</style>`;

const SERVICIO = `
<div class="serv">
  <div class="serv-datos">
    <span class="serv-dato"><b>DÓLAR</b>{{indicadores.dolar}}{{#if indicadores.dolar_fuente}}<i class="serv-fuente">{{indicadores.dolar_fuente}}{{#if indicadores.dolar_actualizado}} · {{indicadores.dolar_actualizado}}{{/if}}</i>{{/if}}</span>
    {{#if indicadores.dolar_paralelo}}<span class="serv-sep">·</span><span class="serv-dato"><b>PARALELO</b>{{indicadores.dolar_paralelo}}</span>{{/if}}
    {{#if indicadores.mostrar_ufv}}<span class="serv-sep">·</span><span class="serv-dato"><b>UFV</b>{{indicadores.ufv}}</span>{{/if}}
    {{#each indicadores.coyuntura}}<span class="serv-sep">·</span><span class="serv-dato"><b>{{rotulo}}</b>{{valor}}</span>{{/each}}
  </div>
  <div class="serv-clima">
    <b>{{#if indicadores.clima_semana.length}}CLIMA{{/if}}</b>
    {{#each indicadores.clima_semana}}<span class="serv-dia"><b>{{dia}}</b><span class="serv-temp">{{max}}°/{{min}}°</span><span class="serv-estado">{{estado}}</span></span>{{/each}}
  </div>
</div>`;

// Pie de identidad: fecha, ciudad, dominio y redes. El documento pide los
// cuatro visibles y las redes no estaban en ningún template.
const IDENTIDAD = `<span class="ident">{{fecha_larga}}{{#if ciudad}} · {{ciudad}}{{/if}} · {{url}}{{#if redes}} · {{redes}}{{/if}}</span>`;

// Registrar los partials es global al módulo de Handlebars, no al template
// compilado, así que hay que hacerlo ANTES de compilar cualquier `.hbs` que los
// use — si no, falla con "The partial servicio could not be found". Se expone
// como función (y no como efecto de importar este archivo) para que cada
// entrada al sistema —el builder real y cualquier test que compile un template
// a mano— lo llame explícitamente. Es idempotente.
export function registrarPartialsPortada(handlebars: typeof import('handlebars')): void {
  for (const [nombre, contenido] of Object.entries(PARTIALS_PORTADA)) {
    handlebars.registerPartial(nombre, contenido);
  }
}

export const PARTIALS_PORTADA: Record<string, string> = {
  'servicio-css': CSS_SERVICIO,
  servicio: SERVICIO,
  identidad: IDENTIDAD,
};
