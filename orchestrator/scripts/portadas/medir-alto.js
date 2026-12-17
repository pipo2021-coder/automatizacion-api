#!/usr/bin/env node
// Mide LOCALMENTE (el Chrome de la Mac, no el del contenedor de jsreport) el
// alto real de una portada y de su zocalo, con TODOS los campos llenos al
// maximo declarado en su template.json — el peor caso. Sirve para saber si un
// cambio de maqueta sigue cerrando en la hoja A4 (1123px) antes de deployarlo.
//
// Es la contraparte barata de medir-cajas.js: aquel mide cuanto texto entra en
// cada espacio y entra por ssh al server; este solo mira si la hoja desborda y
// corre en la Mac, sin tocar produccion.
//
// Uso: node scripts/portadas/medir-alto.js [slug...]   (sin slugs, los 20)
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '../..');
const TEMPLATES = path.join(RAIZ, 'portada-templates');
const Handlebars = require(path.join(RAIZ, 'node_modules/handlebars'));
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ALTO_A4 = 1123;

// Los partials compartidos (franja de servicio) viven en el código, no en
// portada-templates/: se leen de dist/, igual que el resto de estos scripts,
// así que hace falta `npm run build` antes. Sin esto, todo template que use
// `{{> servicio}}` falla con "The partial servicio could not be found".
const { PARTIALS_PORTADA } = require(path.join(RAIZ, 'dist/portadas/portada-partials'));
for (const [nombre, contenido] of Object.entries(PARTIALS_PORTADA)) {
  Handlebars.registerPartial(nombre, contenido);
}

// PNG gris 4x3 (placeholder de foto)
const IMG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAYAAABWKLW/AAAAFElEQVR42mNk+M9QzzCKRsEoAgQADjcCFeIsUEIAAAAASUVORK5CYII=';

const PALABRAS =
  'gobierno municipal aprueba el nuevo plan de transporte para la zona sur mientras vecinos exigen respuestas concretas sobre el agua potable y la basura acumulada en las calles centrales de la ciudad'.split(
    ' ',
  );

function textoDe(n) {
  let s = '';
  let i = 0;
  while (s.length < n) {
    s += (s ? ' ' : '') + PALABRAS[i++ % PALABRAS.length];
  }
  return s.slice(0, n).trim();
}

function construirContexto(slug) {
  const meta = JSON.parse(fs.readFileSync(path.join(TEMPLATES, slug, 'template.json'), 'utf8'));
  const hbs = fs.readFileSync(path.join(TEMPLATES, slug, 'template.hbs'), 'utf8');

  const ctx = {
    nombre_pagina: meta.titulo || slug,
    url: 'www.ejemplo.com.bo',
    whatsapp: '700 12 345',
    fecha_larga: 'jueves 6 de agosto de 2026',
    dia_semana: 'jueves',
    dia_numero: '6',
    casillas: [
      { dia: 'L', num: '3' },
      { dia: 'M', num: '4' },
      { dia: 'M', num: '5' },
      { dia: 'J', num: '6', hoy: true },
      { dia: 'V', num: '7' },
    ],
    indicadores: { dolar: '12,08 Bs', ufv: '2,71', clima: '15°/-1°' },
    logo_data_uri: IMG,
    logo_blanco_data_uri: IMG,
  };

  for (const slot of meta.slots) {
    const s = { categoria: 'Ciudad', imagen_data_uri: slot.foto === false ? undefined : IMG };
    for (const [clave, valor] of Object.entries(slot)) {
      if (['posicion', 'zona', 'foto', 'regla', 'origen', 'criterio'].includes(clave)) continue;
      if (Array.isArray(valor) && typeof valor[0] === 'number') {
        s[clave] = textoDe(valor[1]);
      } else if (valor && typeof valor === 'object' && valor.chars) {
        s[clave] = Array.from({ length: valor.cantidad || 1 }, () => textoDe(valor.chars[1]));
      }
    }
    ctx[`s${slot.posicion}`] = s;
  }

  // campos de diseño referenciados en el hbs pero sin presupuesto declarado
  for (const m of hbs.matchAll(/\{\{\s*(s\d+)\.([a-z_0-9]+)\s*\}\}/g)) {
    const [, slot, campo] = m;
    if (!ctx[slot]) ctx[slot] = { categoria: 'Ciudad', imagen_data_uri: IMG };
    if (ctx[slot][campo] === undefined) ctx[slot][campo] = textoDe(14);
  }
  return { ctx, hbs };
}

const SONDA = `
<script>
(function(){
  var hoja = document.querySelector('.hoja') || document.body;
  var z = document.querySelector('.zocalo');
  var r = {
    hoja_scroll: hoja.scrollHeight,
    hoja_offset: hoja.offsetHeight,
    body_scroll: document.body.scrollHeight,
    zocalo_h: z ? z.offsetHeight : null,
    zocalo_ancho_sobra: z ? z.scrollWidth - z.clientWidth : null,
    zocalo_desborda_hoja: 0
  };
  if (z) {
    var zr = z.getBoundingClientRect(), hr = hoja.getBoundingClientRect(), peor = 0;
    for (var i = 0; i < z.children.length; i++) {
      var cr = z.children[i].getBoundingClientRect();
      peor = Math.max(peor, cr.right - hr.right, hr.left - cr.left);
    }
    r.zocalo_desborda_hoja = Math.round(peor);
    r.zocalo_ancho_texto = Math.round(zr.width);
  }
  var pre = document.createElement('pre');
  pre.id = 'MEDICION';
  pre.textContent = JSON.stringify(r);
  document.body.appendChild(pre);
})();
</script>
`;

function medir(slug) {
  const { ctx, hbs } = construirContexto(slug);
  let html = Handlebars.compile(hbs)(ctx);
  html = html.replace('</body>', SONDA + '</body>');
  const f = path.join(os.tmpdir(), `portada-${slug}-${process.pid}.html`);
  fs.writeFileSync(f, html);
  const dom = execFileSync(
    CHROME,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--window-size=794,1123',
      '--virtual-time-budget=3000',
      '--dump-dom',
      'file://' + f,
    ],
    { encoding: 'utf8', maxBuffer: 200 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] },
  );
  fs.unlinkSync(f);
  const m = dom.match(/<pre id="MEDICION">([^<]+)<\/pre>/);
  if (!m) return { slug, error: 'sonda no corrió' };
  return { slug, ...JSON.parse(m[1].replace(/&quot;/g, '"')) };
}

const slugs = process.argv.slice(2).length
  ? process.argv.slice(2)
  : fs
      .readdirSync(TEMPLATES, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();

let problemas = 0;
for (const slug of slugs) {
  try {
    const r = medir(slug);
    const alertas = [];
    if (r.hoja_scroll > ALTO_A4) alertas.push(`ALTO +${r.hoja_scroll - ALTO_A4}`);
    if (r.zocalo_ancho_sobra > 0) alertas.push(`ANCHO +${r.zocalo_ancho_sobra}`);
    if (r.zocalo_desborda_hoja > 0) alertas.push(`FUERA DE HOJA +${r.zocalo_desborda_hoja}`);
    if (alertas.length) problemas++;
    console.log(
      `${slug.padEnd(24)} hoja=${String(r.hoja_scroll).padStart(5)} zocalo=${String(r.zocalo_h).padStart(3)}` +
        (alertas.length ? '  ⚠ ' + alertas.join(' / ') : '  ok'),
    );
  } catch (e) {
    problemas++;
    console.log(`${slug.padEnd(24)} ERROR ${e.message.split('\n')[0]}`);
  }
}

process.exit(problemas ? 1 : 0);
