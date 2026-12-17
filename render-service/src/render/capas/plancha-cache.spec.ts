import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CapaGrafica } from './capa.types';
import { hashPlancha, obtenerPlanchaPng } from './plancha-cache';
import * as planchaSvg from './plancha-svg';

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#f00"/></svg>';

// Dos fuentes reales del repo que, verificado, reportan nombres de familia
// DISTINTOS ("DejaVu Sans" vs "Bebas Neue") — sirven para el caso feliz de
// texto_fijo. La colisión de Ruling C (misma familia, rutas distintas) se
// simula con dos copias en disco del MISMO archivo bajo nombres distintos,
// sin depender de un segundo assets real que además comparta familia.
const FUENTE_DEJAVU = join(
  __dirname,
  '..',
  '..',
  '..',
  'assets',
  'default',
  'DejaVuSans-Bold.ttf',
);

// Cada test se lleva su propio directorio temporal (los PNG del caché son
// content-addressed: compartir uno haría que un test viera las entradas de
// otro). Se anotan acá para borrarlos al final — sin esto, cada corrida de
// la suite deja tantos árboles en /tmp como tests haya, con sus PNG adentro.
const temporales: string[] = [];

afterAll(async () => {
  await Promise.all(
    temporales.map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function entorno(): Promise<{ dir: string; archivo: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'plancha-'));
  temporales.push(dir);
  const archivo = join(dir, 'pieza.svg');
  await writeFile(archivo, SVG);
  return { dir, archivo };
}

// Alto en píxeles de un PNG, leído del IHDR (bytes 20-24, big-endian). Se
// usa para comprobar que la plancha servida es la que corresponde al alto
// canónico pedido, no la de otra entrada del caché.
function altoDelPng(bytes: Buffer): number {
  return bytes.readUInt32BE(20);
}

// Ancho en píxeles de un PNG, leído del IHDR (bytes 16-20, big-endian) —
// mismo criterio que altoDelPng, para el caso análogo del ancho canónico.
function anchoDelPng(bytes: Buffer): number {
  return bytes.readUInt32BE(16);
}

function capa(archivo: string): CapaGrafica {
  return {
    id: 'p',
    nombre: 'Pieza',
    visible: true,
    bloqueada: false,
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    tipo: 'imagen',
    archivo,
    ajuste: 'contener',
  };
}

function capaTexto(id: string, fuente: string): CapaGrafica {
  return {
    id,
    nombre: id,
    visible: true,
    bloqueada: false,
    x: 10,
    y: 10,
    w: 180,
    h: 40,
    tipo: 'texto_fijo',
    texto: 'Hola',
    fuente,
    tamano: 24,
    color: '#fff',
    align: 'izquierda',
  };
}

describe('hashPlancha', () => {
  it('cambia cuando cambia el contenido de una pieza, con la misma ruta', () => {
    const capas = [capa('/x/pieza.svg')];
    const a = hashPlancha(capas, 1080, 1080, 1920, ['aaa']);
    const b = hashPlancha(capas, 1080, 1080, 1920, ['bbb']);
    expect(a).not.toBe(b);
  });

  it('cambia cuando cambia el ancho del lienzo', () => {
    const capas = [capa('/x/pieza.svg')];
    expect(hashPlancha(capas, 1080, 1080, 1920, ['aaa'])).not.toBe(
      hashPlancha(capas, 2160, 1080, 1920, ['aaa']),
    );
  });

  // El alto canónico no aparece en ninguna capa cuando la plancha no toca
  // los bordes del lienzo (una firma en una esquina), pero sí decide el alto
  // del PNG. Las capas de acá son deliberadamente idénticas entre las dos
  // llamadas: si el alto canónico no entrara a la clave, los dos hashes
  // serían el mismo y la segunda plancha recibiría el PNG de la primera.
  it('cambia cuando cambia el alto canónico, con las mismas capas', () => {
    const capas = [capa('/x/pieza.svg')];
    expect(hashPlancha(capas, 1080, 1080, 1920, ['aaa'])).not.toBe(
      hashPlancha(capas, 1080, 1080, 1350, ['aaa']),
    );
  });

  // Mismo razonamiento que el alto: el ancho canónico decide el ANCHO del
  // viewBox de la plancha (resvg ajusta por ancho), y una plancha sin capas
  // que toquen el borde derecho no lo refleja en ninguna capa. Sin el ancho
  // canónico en la clave, dos lienzos de distinto ancho pero mismas capas y
  // mismo canvasWidth colisionarían en la misma entrada.
  it('cambia cuando cambia el ancho canónico, con las mismas capas', () => {
    const capas = [capa('/x/pieza.svg')];
    expect(hashPlancha(capas, 1080, 1080, 1920, ['aaa'])).not.toBe(
      hashPlancha(capas, 1080, 2160, 1920, ['aaa']),
    );
  });

  it('es estable para la misma entrada', () => {
    const capas = [capa('/x/pieza.svg')];
    expect(hashPlancha(capas, 1080, 1080, 1920, ['aaa'])).toBe(
      hashPlancha(capas, 1080, 1080, 1920, ['aaa']),
    );
  });
});

describe('obtenerPlanchaPng', () => {
  it('rasteriza y deja el PNG en el caché', async () => {
    const { dir, archivo } = await entorno();
    const cacheDir = join(dir, 'cache');

    const ruta = await obtenerPlanchaPng({
      capas: [capa(archivo)],
      canonicalWidth: 200,
      canonicalHeight: 200,
      canvasWidth: 200,
      cacheDir,
    });

    expect(ruta.startsWith(cacheDir)).toBe(true);
    const contenido = await readdir(cacheDir);
    expect(contenido).toContain(ruta.split('/').pop());
  });

  it('la segunda llamada devuelve la misma ruta sin rasterizar de nuevo', async () => {
    const { dir, archivo } = await entorno();
    const cacheDir = join(dir, 'cache');
    const opts = {
      capas: [capa(archivo)],
      canonicalWidth: 200,
      canonicalHeight: 200,
      canvasWidth: 200,
      cacheDir,
    };

    const primera = await obtenerPlanchaPng(opts);
    const segunda = await obtenerPlanchaPng(opts);

    expect(segunda).toBe(primera);
    // Un solo PNG: la segunda llamada no generó otro archivo.
    expect(
      (await readdir(cacheDir)).filter((f) => f.endsWith('.png')),
    ).toHaveLength(1);
  });

  it('cambiar el contenido de la pieza produce otra entrada de caché', async () => {
    const { dir, archivo } = await entorno();
    const cacheDir = join(dir, 'cache');
    const opts = {
      capas: [capa(archivo)],
      canonicalWidth: 200,
      canonicalHeight: 200,
      canvasWidth: 200,
      cacheDir,
    };

    const primera = await obtenerPlanchaPng(opts);
    await writeFile(archivo, SVG.replace('#f00', '#00f'));
    const segunda = await obtenerPlanchaPng(opts);

    expect(segunda).not.toBe(primera);
  });

  it('la segunda llamada NO vuelve a rasterizar (construirPlanchaSvg se invoca una sola vez para dos llamadas idénticas)', async () => {
    const { dir, archivo } = await entorno();
    const cacheDir = join(dir, 'cache');
    const opts = {
      capas: [capa(archivo)],
      canonicalWidth: 200,
      canonicalHeight: 200,
      canvasWidth: 200,
      cacheDir,
    };

    // El PNG cacheado es content-addressed: si el atajo de cache-hit
    // desapareciera, las dos llamadas rasterizarían de nuevo y escribirían
    // el MISMO nombre de archivo con los mismos bytes — la comparación de
    // rutas y el conteo de archivos del test de arriba seguirían pasando
    // igual, sin detectar la regresión. Este test mide la rasterización en
    // sí (vía un espía sobre construirPlanchaSvg, el paso que solo corre en
    // el camino de cache-miss), no un efecto observable que la
    // determinicidad del hash puede enmascarar.
    const espia = jest.spyOn(planchaSvg, 'construirPlanchaSvg');

    await obtenerPlanchaPng(opts);
    await obtenerPlanchaPng(opts);

    expect(espia).toHaveBeenCalledTimes(1);
    espia.mockRestore();
  });

  it('cambiar el contenido de una fuente de texto_fijo (misma ruta) invalida el caché — sin esto, re-subir una fuente deja servido el PNG con la fuente vieja', async () => {
    const { dir, archivo } = await entorno();
    const cacheDir = join(dir, 'cache');
    const fuenteCopia = join(dir, 'fuente-copia.ttf');
    await writeFile(fuenteCopia, await readFile(FUENTE_DEJAVU));

    const opts = {
      capas: [capa(archivo), capaTexto('t1', fuenteCopia)],
      canonicalWidth: 200,
      canonicalHeight: 200,
      canvasWidth: 200,
      cacheDir,
    };

    const primera = await obtenerPlanchaPng(opts);
    // Bytes de más al final: un .ttf sigue siendo un documento válido (sus
    // tablas se referencian por offsets absolutos desde el inicio, no desde
    // el final) pero el CONTENIDO del archivo cambió — verificado que
    // opentype.js sigue resolviendo el mismo nombre de familia tras esto,
    // así que el único efecto que se está midiendo acá es la invalidación
    // de caché, no un font realmente corrupto.
    await writeFile(
      fuenteCopia,
      Buffer.concat([await readFile(FUENTE_DEJAVU), Buffer.from([0, 1, 2, 3])]),
    );
    const segunda = await obtenerPlanchaPng(opts);

    expect(segunda).not.toBe(primera);
  });

  it('resuelve el nombre de familia real de una capa texto_fijo y rasteriza sin lanzar', async () => {
    const { dir, archivo } = await entorno();
    const cacheDir = join(dir, 'cache');

    const ruta = await obtenerPlanchaPng({
      capas: [capa(archivo), capaTexto('t1', FUENTE_DEJAVU)],
      canonicalWidth: 200,
      canonicalHeight: 200,
      canvasWidth: 200,
      cacheDir,
    });

    expect(ruta.startsWith(cacheDir)).toBe(true);
  });

  it('Ruling C: dos rutas de fuente distintas que resuelven a la misma familia dentro de la misma plancha lanzan un error claro', async () => {
    const { dir, archivo } = await entorno();
    const cacheDir = join(dir, 'cache');

    // Copia en disco del mismo .ttf bajo otro nombre de archivo: misma
    // familia interna ("DejaVu Sans"), ruta distinta — exactamente el caso
    // ambiguo que Ruling C exige rechazar (nunca deja que resvg elija).
    const copia = join(dir, 'DejaVuSansBold-copia.ttf');
    await writeFile(copia, await readFile(FUENTE_DEJAVU));

    await expect(
      obtenerPlanchaPng({
        capas: [
          capa(archivo),
          capaTexto('t1', FUENTE_DEJAVU),
          capaTexto('t2', copia),
        ],
        canonicalWidth: 200,
        canonicalHeight: 200,
        canvasWidth: 200,
        cacheDir,
      }),
    ).rejects.toThrow(/DejaVu Sans/);
  });

  // La capa va a 20,20 con 60×60: NO toca ningún borde, así que su JSON es
  // idéntico para los dos altos canónicos y el `canvasWidth` también. Si el
  // alto canónico no estuviera en la clave, las dos llamadas compartirían
  // entrada y la segunda recibiría, en silencio, el PNG de 200px de alto de
  // la primera en vez del de 400.
  it('dos planchas que solo difieren en el alto canónico no comparten entrada de caché', async () => {
    const { dir, archivo } = await entorno();
    const cacheDir = join(dir, 'cache');
    const chica: CapaGrafica = { ...capa(archivo), x: 20, y: 20, w: 60, h: 60 };
    const comun = {
      capas: [chica],
      canonicalWidth: 200,
      canvasWidth: 200,
      cacheDir,
    };

    const baja = await obtenerPlanchaPng({ ...comun, canonicalHeight: 200 });
    const alta = await obtenerPlanchaPng({ ...comun, canonicalHeight: 400 });

    expect(alta).not.toBe(baja);
    expect(altoDelPng(await readFile(baja))).toBe(200);
    expect(altoDelPng(await readFile(alta))).toBe(400);
  });

  // Mismo razonamiento que el test de arriba, para el ancho: la capa a
  // 20,20 60×60 no toca ningún borde, así que su JSON —y el `canvasWidth`,
  // fijo en 540— es idéntico para los dos anchos canónicos. Si el ancho
  // canónico no estuviera en la clave, la segunda llamada recibiría, en
  // silencio, el PNG de la primera (resvg ajusta por ancho, así que el alto
  // resultante también cambia con el ancho canónico: 540×540 vs 540×270).
  it('no comparten entrada de caché dos planchas con distinto ancho canónico', async () => {
    const { dir, archivo } = await entorno();
    const cacheDir = join(dir, 'cache');
    const chica: CapaGrafica = { ...capa(archivo), x: 20, y: 20, w: 60, h: 60 };
    const comun = {
      capas: [chica],
      canonicalHeight: 1080,
      canvasWidth: 540,
      cacheDir,
    };

    const a = await obtenerPlanchaPng({ ...comun, canonicalWidth: 1080 });
    const b = await obtenerPlanchaPng({ ...comun, canonicalWidth: 2160 });

    expect(b).not.toBe(a);
    expect(anchoDelPng(await readFile(a))).toBe(540);
    expect(anchoDelPng(await readFile(b))).toBe(540);
    expect(altoDelPng(await readFile(a))).toBe(540);
    expect(altoDelPng(await readFile(b))).toBe(270);
  });

  describe('la animación no entra en el hash', () => {
    const capa = {
      id: 'logo', nombre: 'Logo', tipo: 'imagen' as const,
      visible: true, bloqueada: false, x: 0, y: 0, w: 100, h: 100,
      archivo: 'assets/logo.svg', ajuste: 'contener' as const,
    };
    const conAnim = (retardo_ms: number) => ({
      ...capa,
      animacion: { entrada: { tipo: 'aparecer' as const, retardo_ms, duracion_ms: 300 } },
    });

    // La plancha se rasteriza con la capa en su POSICION FINAL: la animacion
    // la mueve el overlay, no el raster. Dos retardos distintos dan el mismo
    // PNG, y meter `animacion` en la clave generaria una entrada de cache por
    // cada retardo — sobre un cache que no tiene politica de retencion.
    it('dos retardos distintos comparten hash', () => {
      expect(hashPlancha([conAnim(0)] as never, 1080, 1080, 1920, ['h'])).toBe(
        hashPlancha([conAnim(900)] as never, 1080, 1080, 1920, ['h']),
      );
    });

    it('una capa con animación hashea igual que la misma sin animación', () => {
      expect(hashPlancha([conAnim(0)] as never, 1080, 1080, 1920, ['h'])).toBe(
        hashPlancha([capa] as never, 1080, 1080, 1920, ['h']),
      );
    });

    it('pero un cambio real de la capa sí cambia el hash', () => {
      expect(hashPlancha([conAnim(0)] as never, 1080, 1080, 1920, ['h'])).not.toBe(
        hashPlancha([{ ...conAnim(0), x: 50 }] as never, 1080, 1080, 1920, ['h']),
      );
    });
  });
});
