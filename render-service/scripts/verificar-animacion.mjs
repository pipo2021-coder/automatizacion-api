#!/usr/bin/env node
/**
 * Arnés de aceptación de la animación por capas.
 *
 * Mide, frame por frame, DÓNDE cae y CON QUÉ opacidad una capa sonda de color
 * único a lo largo de un render real. Existe porque un test de string del
 * filtergraph no prueba nada de lo que importa: comprobar que el comando
 * contiene `fade=t=in:st=0.5` verifica que se escribió lo que queríamos
 * escribir, no que el logo aparezca.
 *
 * DOS REGLAS QUE NO SE PUEDEN RELAJAR:
 *
 * 1. Llama a `render-service` DIRECTO, nunca al endpoint de preview. Medido el
 *    2026-09-01: los 7 formatos previsualizan siempre a escala 1.0, así que un
 *    arnés montado sobre el preview sería ciego POR CONSTRUCCIÓN a los errores
 *    de escala — exactamente el defecto que ya tuvo el arnés SSIM de la fase 1,
 *    que solo medía escalas donde el redondeo cierra limpio.
 *
 * 2. La entrada tiene resolución NO canónica, para que el render corra con
 *    escala != 1.
 *
 * Uso:
 *   node scripts/verificar-animacion.mjs --pagina <id> --formato vertical --alto 1440
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pares, valor, i, todos) => {
    if (valor.startsWith('--')) pares.push([valor.slice(2), todos[i + 1]]);
    return pares;
  }, []),
);

const PAGINA = args.pagina;
const FORMATO = args.formato ?? 'vertical';
const ALTO = Number(args.alto ?? 1440);
const RENDER_URL = args['render-url'] ?? 'http://localhost:3000';

if (!PAGINA) {
  console.error('Falta --pagina <id>. Ver el encabezado de este archivo.');
  process.exit(2);
}

// Magenta puro: no aparece en ninguna línea gráfica real, así que el bounding
// box del color es la sonda y nada más.
const SONDA = { r: 255, g: 0, b: 255 };

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'verificar-animacion-'));
  let fallas = 0;

  try {
    const documento = await pedirJson(
      `${RENDER_URL}/paginas/${PAGINA}/linea-grafica/${FORMATO}`,
    );
    const { canonical_width: cw, canonical_height: ch } = documento;

    const sonda = documento.capas.find((c) => c.id === 'probe-animacion');
    if (!sonda) {
      console.error(
        'La pila no tiene la capa "probe-animacion". Agregala con el PUT antes de correr esto.',
      );
      process.exit(2);
    }

    // Entrada con la MISMA proporción que el canónico pero otra resolución:
    // así el formato elegido es el mismo y la escala deja de ser 1.
    const anchoEntrada = Math.round((cw / ch) * ALTO);
    const entrada = join(dir, 'entrada.mp4');
    await exec('ffmpeg', [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi',
      '-i', `color=c=black:s=${anchoEntrada}x${ALTO}:d=4:r=30`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      entrada,
    ]);

    const escala = ALTO / ch;
    console.log(`página ${PAGINA} · formato ${FORMATO}`);
    console.log(`canónico ${cw}x${ch} · entrada ${anchoEntrada}x${ALTO} · escala ${escala.toFixed(4)}`);
    if (Math.abs(escala - 1) < 1e-9) {
      console.error('\nLa escala es 1: este arnés no probaría nada. Elegí otro --alto.');
      process.exit(2);
    }

    const salida = await pedirJson(`${RENDER_URL}/render`, {
      videoPath: entrada,
      pageId: PAGINA,
      text: 'Titular de verificación de animación',
      subtitle: 'Bajada de verificación',
      categoria: 'PRUEBA',
    });

    const anim = sonda.animacion ?? {};
    const entradaAnim = anim.entrada;

    const esperado = {
      x0: Math.round(sonda.x * escala),
      y0: Math.round(sonda.y * escala),
      x1: Math.round((sonda.x + sonda.w) * escala) - 1,
      y1: Math.round((sonda.y + sonda.h) * escala) - 1,
    };
    const lienzo = {
      width: Math.round(cw * escala),
      height: Math.round(ch * escala),
    };

    console.log(`\nsonda canónica: x=${sonda.x} y=${sonda.y} ${sonda.w}x${sonda.h}`);
    console.log(
      `posición final esperada: x=${esperado.x0}..${esperado.x1} y=${esperado.y0}..${esperado.y1}\n`,
    );

    // ORÁCULO INDEPENDIENTE: el desplazamiento esperado se calcula acá, con la
    // definición de la animación, sin mirar cómo lo implementa el render. Si
    // este arnés reusara `expresiones-animacion.ts` no probaría nada: un error
    // en la fórmula pasaría por los dos lados igual.
    const desplazamientoEn = (t) => {
      if (!entradaAnim || entradaAnim.tipo !== 'deslizar') return { dx: 0, dy: 0 };
      const inicio = entradaAnim.retardo_ms / 1000;
      const dur = entradaAnim.duracion_ms / 1000;
      const avance = Math.min(1, Math.max(0, (t - inicio) / dur));
      const lado = ['izquierda', 'derecha'].includes(entradaAnim.desde)
        ? lienzo.width
        : lienzo.height;
      const signo = ['izquierda', 'arriba'].includes(entradaAnim.desde) ? -1 : 1;
      const corrimiento = signo * lado * (1 - avance);
      return ['izquierda', 'derecha'].includes(entradaAnim.desde)
        ? { dx: corrimiento, dy: 0 }
        : { dx: 0, dy: corrimiento };
    };

    const momentos = [];
    if (entradaAnim) {
      const inicio = entradaAnim.retardo_ms / 1000;
      const dur = entradaAnim.duracion_ms / 1000;
      momentos.push(
        { t: Math.max(0, inicio - 0.1), etiqueta: 'antes de entrar' },
        // 90% del avance: lo bastante adentro como para que la sonda esté en
        // el lienzo, y lo bastante lejos del final como para que un render
        // que ignore el tiempo (y la deje ya en su lugar) se note.
        { t: inicio + dur * 0.9, etiqueta: 'casi entrada' },
        { t: inicio + dur + 0.2, etiqueta: 'entrada terminada' },
      );
    } else {
      momentos.push({ t: 1, etiqueta: 'sin animación' });
    }

    for (const momento of momentos) {
      const frame = join(dir, `frame-${momento.t}.png`);
      await exec('ffmpeg', [
        '-y', '-loglevel', 'error',
        '-ss', String(momento.t),
        '-i', salida.outputPath,
        '-frames:v', '1',
        frame,
      ]);

      const caja = await medirColor(frame, dir);
      const { dx, dy } = desplazamientoEn(momento.t);
      const veredicto = evaluar(caja, esperado, dx, dy, lienzo);
      if (!veredicto.ok) fallas += 1;

      console.log(
        `t=${momento.t.toFixed(2)}s  ${momento.etiqueta.padEnd(20)} ` +
          `${veredicto.ok ? '✓' : '✗'} ${veredicto.detalle}`,
      );
    }

    await rm(salida.outputPath, { force: true });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  console.log(fallas === 0 ? '\nOK' : `\n${fallas} comprobación(es) fallaron`);
  process.exit(fallas === 0 ? 0 : 1);
}

// Bounding box del color de la sonda. Se pasa por rawvideo en vez de usar una
// librería de imágenes: ffmpeg ya es dependencia dura de este servicio.
async function medirColor(pngPath, dir) {
  const raw = join(dir, 'frame.raw');
  const { stdout } = await exec('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height', '-of', 'json', pngPath,
  ]);
  const { width, height } = JSON.parse(stdout).streams[0];
  await exec('ffmpeg', ['-y', '-loglevel', 'error', '-i', pngPath, '-f', 'rawvideo', '-pix_fmt', 'rgb24', raw]);
  const bytes = await readFile(raw);

  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1, n = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 3;
      if (bytes[i] > 200 && bytes[i + 1] < 60 && bytes[i + 2] > 200) {
        x0 = Math.min(x0, x); y0 = Math.min(y0, y);
        x1 = Math.max(x1, x); y1 = Math.max(y1, y);
        n += 1;
      }
    }
  }
  return n === 0 ? null : { x0, y0, x1, y1, pixeles: n };
}

function evaluar(caja, esperado, dx, dy, lienzo) {
  const x0 = Math.round(esperado.x0 + dx);
  const y0 = Math.round(esperado.y0 + dy);
  const x1 = Math.round(esperado.x1 + dx);
  const y1 = Math.round(esperado.y1 + dy);
  const dentro = x1 >= 0 && y1 >= 0 && x0 < lienzo.width && y0 < lienzo.height;

  if (!dentro) {
    return caja === null
      ? { ok: true, detalle: `fuera del lienzo (x=${x0}..${x1}), no se ve — correcto` }
      : { ok: false, detalle: `debería estar fuera del lienzo y se ve en x=${caja.x0}..${caja.x1}` };
  }

  if (caja === null) {
    return { ok: false, detalle: `debería verse en x=${x0}..${x1} y=${y0}..${y1} y no aparece` };
  }

  // 1 px de tolerancia: es el residuo conocido del redondeo de la geometría
  // escalada, ya documentado para el titular centrado.
  const desvioX = caja.x0 - Math.max(0, x0);
  const desvioY = caja.y0 - Math.max(0, y0);
  const ok = Math.abs(desvioX) <= 1 && Math.abs(desvioY) <= 1;

  return {
    ok,
    detalle:
      `x=${caja.x0}..${caja.x1} y=${caja.y0}..${caja.y1} ` +
      `(esperado x=${Math.max(0, x0)} y=${Math.max(0, y0)}, desvío ${desvioX >= 0 ? '+' : ''}${desvioX}/${desvioY >= 0 ? '+' : ''}${desvioY})`,
  };
}

async function pedirJson(url, body) {
  const respuesta = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!respuesta.ok) {
    throw new Error(`${url} respondió ${respuesta.status}: ${(await respuesta.text()).slice(0, 300)}`);
  }
  return respuesta.json();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(2);
});
