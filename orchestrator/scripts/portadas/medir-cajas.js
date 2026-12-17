// Mide, con el MISMO Chrome que rasteriza las portadas, cuánto texto entra de
// verdad en cada espacio de cada template. El presupuesto declarado en el
// template.json es una estimación de diseño; esto mide la caja real.
//
// Cómo: se arma la portada con texto de relleno de EXACTAMENTE el máximo
// declarado por campo, cada uno con un marcador único al principio. Luego, en
// el navegador, se busca cada marcador, se sube hasta el primer ancestro que
// recorta (overflow hidden con contenido más alto que la caja) y se reporta
// cuánto sobra. Sin marcadores habría que adivinar qué campo causó el desborde.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ORCH = path.resolve(__dirname, '../..');
process.chdir(ORCH);
const { TemplateRegistry } = require(path.join(ORCH, 'dist/portadas/template-registry.js'));
const { construirHtml } = require(path.join(ORCH, 'dist/portadas/html-builder.js'));

// 1x1 transparente: las fotos van dimensionadas por CSS, así que su contenido
// no cambia el alto de la caja.
const PIXEL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function relleno(marcador, largo) {
  // El marcador va primero para poder ubicarlo en el DOM; el resto es texto
  // corriente con espacios, para que el salto de línea se comporte como el de
  // un texto real y no como el de una palabra kilométrica.
  const palabra = 'texto ';
  let texto = `${marcador} `;
  while (texto.length < largo) texto += palabra;
  return texto.slice(0, largo);
}

function armarHtml(slug) {
  const registry = new TemplateRegistry();
  const template = registry.resolver(slug);
  const marcadores = {};

  const notas = template.meta.slots.map((slot) => {
    const textos = {};
    for (const [clave, [, max]] of Object.entries(slot.presupuestos)) {
      const marcador = `@@${slot.posicion}_${clave}@@`;
      marcadores[marcador] = { posicion: slot.posicion, clave, max, esArray: false };
      textos[clave] = relleno(marcador, max);
    }
    for (const [clave, estructura] of Object.entries(slot.estructuras)) {
      textos[clave] = Array.from({ length: estructura.cantidad }, (_, i) => {
        const marcador = `@@${slot.posicion}_${clave}_${i}@@`;
        marcadores[marcador] = {
          posicion: slot.posicion,
          clave,
          indice: i,
          max: estructura.chars[1],
          esArray: true,
        };
        return relleno(marcador, estructura.chars[1]);
      });
    }
    return { posicion: slot.posicion, textos, imagenPath: undefined, categoria: 'Política' };
  });

  const ctx = {
    nombre_pagina: template.meta.titulo,
    url: 'ejemplo.com',
    whatsapp: '700 12 345',
    fecha: new Date('2026-08-05T12:00:00-04:00'),
    region: 'La Paz',
    indicadores: { dolar: 'Bs 12,08', ufv: '3,32315', clima: '15°/-1°' },
    notas,
    logoDataUris: { logo: PIXEL, logo_blanco: PIXEL },
  };

  let html = construirHtml(ctx, template);
  // Las fotos reales no están: se reemplazan por el pixel para que ninguna
  // imagen rota altere la maqueta.
  html = html.replace(/src="(?!data:)[^"]*"/g, `src="${PIXEL}"`);
  return { html, marcadores };
}

const MEDIDOR = `
const puppeteer = require('/app/node_modules/puppeteer');
let entrada = '';
process.stdin.on('data', (c) => (entrada += c));
process.stdin.on('end', async () => {
  const { html, marcadores } = JSON.parse(entrada);
  // El puppeteer del contenedor no trae su propio Chrome: usa el chromium del
  // sistema, que es el MISMO con el que jsreport rasteriza las portadas — que
  // es justamente lo que hace confiable la medición.
  const browser = await puppeteer.launch({
    executablePath: '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
    protocolTimeout: 120000,
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 794, height: 1123 });
  // domcontentloaded en vez de load: el contenedor no tiene salida a
  // internet y una fuente por URL deja el evento load colgado hasta el timeout.
  // (Interceptar y abortar esos pedidos parecía más prolijo, pero deja el
  // renderer ocupado y el evaluate posterior nunca vuelve.)
  await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 30000 });
  // Nada de document.fonts.ready: las fuentes del template se referencian por
  // URL y adentro del contenedor no resuelven, así que esa promesa no cierra
  // nunca y la medición se cuelga. Una espera corta alcanza — lo que se mide
  // es la maqueta, y las fuentes ya están embebidas o caen a la de sistema.
  await new Promise((r) => setTimeout(r, 1500));
  console.error('paso: contenido cargado');
  const cuantos = await page.evaluate(() => document.querySelectorAll('*').length);
  console.error('paso: evaluate trivial ok, elementos = ' + cuantos);

  const resultado = await page.evaluate(() => {
    // Una sola pasada por nodos de TEXTO: buscar cada marcador recorriendo
    // todos los elementos y llamando textContent por cada uno serializa el
    // subárbol una y otra vez, y con esta maqueta el navegador se cuelga.
    const elementoPorMarcador = new Map();
    const paseador = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let nodo = paseador.nextNode(); nodo; nodo = paseador.nextNode()) {
      const encontrados = nodo.nodeValue.match(/@@[^@]+@@/g);
      if (!encontrados) continue;
      for (const marcador of encontrados) {
        if (!elementoPorMarcador.has(marcador)) elementoPorMarcador.set(marcador, nodo.parentElement);
      }
    }

    const recorta = (el) => {
      const estilo = getComputedStyle(el);
      return estilo.overflow === 'hidden' || estilo.overflowY === 'hidden';
    };

    return [...elementoPorMarcador.keys()].map((marcador) => {
      const el = elementoPorMarcador.get(marcador);

      // Sube hasta el primer ancestro que recorta y compara alto real vs caja.
      let nodo = el, desborde = 0, cajaAlto = 0, contenidoAlto = 0;
      while (nodo && nodo !== document.body) {
        if (recorta(nodo) && nodo.scrollHeight > nodo.clientHeight + 1) {
          desborde = nodo.scrollHeight - nodo.clientHeight;
          cajaAlto = nodo.clientHeight;
          contenidoAlto = nodo.scrollHeight;
          break;
        }
        nodo = nodo.parentElement;
      }
      const rect = el.getBoundingClientRect();
      const fueraDeHoja = Math.max(0, Math.round(rect.bottom - 1123));
      return { marcador, desborde, cajaAlto, contenidoAlto, fueraDeHoja };
    });
  });

  await browser.close();
  console.log(JSON.stringify(resultado));
});
`;

function medir(slug) {
  const { html, marcadores } = armarHtml(slug);
  // El script viaja en base64: mandarlo como texto por ssh -> docker exec lo
  // rompe (dos capas de escapado, comillas y saltos de línea).
  const b64 = Buffer.from(MEDIDOR, 'utf8').toString('base64');
  const salida = execFileSync(
    'ssh',
    [
      '-o', 'ConnectTimeout=20',
      '-i', `${process.env.HOME}/.ssh/id_ed25519_srv_render`,
      'user@host',
      `docker exec -i automatizacion-jsreport-1 node -e 'eval(Buffer.from("${b64}","base64").toString("utf8"))'`,
    ],
    { input: JSON.stringify({ html, marcadores }), maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' },
  );
  const medidas = JSON.parse(salida.trim().split('\n').pop());
  return medidas.map((m) => ({ ...m, ...marcadores[m.marcador] }));
}

const slug = process.argv[2] || 'de-la-ceja';
const medidas = medir(slug);
const problemas = medidas.filter((m) => m.desborde > 0 || m.fueraDeHoja > 0 || m.estado);
console.log(`\n=== ${slug} — ${medidas.length} campos medidos, ${problemas.length} con problema ===`);
for (const p of problemas) {
  if (p.estado) { console.log(`  ${p.marcador}: ${p.estado}`); continue; }
  const exceso = p.cajaAlto > 0 ? Math.round((p.desborde / p.cajaAlto) * 100) : 0;
  console.log(
    `  ${p.marcador} (max ${p.max}): desborda ${p.desborde}px de ${p.cajaAlto}px (${exceso}%)` +
      (p.fueraDeHoja ? ` · ${p.fueraDeHoja}px fuera de la hoja` : ''),
  );
}
fs.writeFileSync(
  path.join(__dirname, `medidas-${slug}.json`),
  JSON.stringify(medidas, null, 2),
);
