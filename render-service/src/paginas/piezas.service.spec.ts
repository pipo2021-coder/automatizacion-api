import { BadRequestException, ConflictException } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import mongoose from 'mongoose';
import { PaginaDocument, PaginaSchema } from './paginas.schema';
import { PaginasService } from './paginas.service';
import { PiezasService } from './piezas.service';
import { Capa } from '../render/capas/capa.types';

const Model =
  mongoose.models.PaginaSpecPiezas ?? mongoose.model('PaginaSpecPiezas', PaginaSchema);

const svgBuffer = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 200"></svg>',
);

// viewBox con offsets negativos — arte válido y común (ver Finding I1 de
// la revisión), que la regex de `readSvgDimensions` (fase 1, no tocada
// acá) no puede parsear porque exige cuatro números no negativos.
const svgViewboxNegativo = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 -10 100 200"></svg>',
);

// Cada test se lleva su propio ASSETS_DIR temporal — a diferencia de
// plancha-cache.spec.ts (donde cada test arma su propio subdirectorio a
// mano), acá el aislamiento tiene que ser POR TEST y no solo por página:
// "lista las piezas de esa página y solo esas" sube a la misma paginaId
// que los tests anteriores y espera encontrar exactamente 1, así que un
// ASSETS_DIR compartido entre tests acumularía las piezas de los tests de
// arriba y el conteo mentiría. Se anotan todos para borrarlos al final —
// dos specs de este proyecto ya dejan temp dirs sueltos, no sumar un
// tercero.
const temporales: string[] = [];
const findByIdMock = jest.fn();
let service: PiezasService;

beforeEach(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'piezas-'));
  temporales.push(dir);
  process.env.ASSETS_DIR = dir;
  findByIdMock.mockReset();
  service = new PiezasService({ findById: findByIdMock } as unknown as PaginasService);
});

afterAll(async () => {
  delete process.env.ASSETS_DIR;
  await Promise.all(
    temporales.map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

// Un OverlayFormat completo (con los campos numéricos que el schema exige)
// para armar fixtures de página con N formatos.
function overlayFormato(aspectRatio: string, capas: Capa[]) {
  return {
    aspect_ratio: aspectRatio,
    franja_svg_path: './assets/default/DejaVuSans-Bold.ttf',
    logo_svg_path: './assets/default/DejaVuSans-Bold.ttf',
    canonical_width: 1080,
    canonical_height: 1920,
    text_x: 60,
    text_y: 1530,
    font_size: 52,
    capas,
  };
}

// Documento de Mongoose real, no un objeto literal — mismo motivo que
// capas.service.spec.ts: un objeto plano preserva identidad y no ejercita
// la lectura real de `overlay_formats[].capas` que hace `borrar()`.
function paginaConFormatos(formatos: ReturnType<typeof overlayFormato>[]): PaginaDocument {
  return new Model({
    nombre: 'Test',
    fb_page_id: '1',
    font_path: './assets/default/DejaVuSans-Bold.ttf',
    font_color: 'white',
    overlay_formats: formatos,
  }) as PaginaDocument;
}

function paginaSinCapas(): PaginaDocument {
  return paginaConFormatos([overlayFormato('vertical', [])]);
}

function paginaConCapaQueUsa(archivo: string): PaginaDocument {
  const capaImagen: Capa = {
    id: 'img1',
    nombre: 'Logo',
    visible: true,
    bloqueada: false,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    tipo: 'imagen',
    archivo,
    ajuste: 'contener',
  };
  // La capa que referencia el archivo vive en el SEGUNDO formato, no en el
  // primero (Finding I3 de la revisión): un fixture con un solo formato no
  // puede distinguir "mira overlay_formats[0]" de "mira CUALQUIER
  // formato", que es justo la palabra que el punto de diseño 3 usa. El
  // primer formato queda deliberadamente sin capas.
  return paginaConFormatos([
    overlayFormato('vertical', []),
    overlayFormato('horizontal', [capaImagen]),
  ]);
}

describe('PiezasService', () => {
  it('guarda la pieza bajo el id de la página, no bajo su nombre', async () => {
    const pieza = await service.subir('64f000000000000000000001', 'Logo Nuevo.svg', svgBuffer);
    expect(pieza.archivo).toMatch(/_piezas\/64f000000000000000000001\/[0-9a-f-]+\.svg$/);
    expect(existsSync(pieza.archivo)).toBe(true);
  });

  it('conserva el nombre original para mostrarlo en el editor', async () => {
    const pieza = await service.subir('64f000000000000000000001', 'Logo Nuevo.svg', svgBuffer);
    expect(pieza.nombre_original).toBe('Logo Nuevo.svg');
  });

  // Finding I3 de la revisión: los 7 tests originales pasaban igual si se
  // borraba el mecanismo del sidecar ENTERO (escritura en `subir` +
  // lectura en `leerPieza`), porque el único test de nombre_original leía
  // el retorno EN MEMORIA de `subir()`, nunca un round-trip real por
  // `listar()`. Este test cierra ese hueco.
  it('el nombre original sobrevive un viaje de ida y vuelta por listar() (sidecar)', async () => {
    await service.subir('64f000000000000000000001', 'Logo Nuevo.svg', svgBuffer);
    const lista = await service.listar('64f000000000000000000001');
    expect(lista).toHaveLength(1);
    expect(lista[0].nombre_original).toBe('Logo Nuevo.svg');
  });

  it('lee las dimensiones intrínsecas de un SVG', async () => {
    const pieza = await service.subir('64f000000000000000000001', 'p.svg', svgBuffer);
    expect(pieza.ancho).toBe(100);
    expect(pieza.alto).toBe(200);
  });

  it('rechaza una extensión no soportada con un mensaje que la nombra', async () => {
    // Dos aserciones separadas: clase Y mensaje. `rejects.toThrow(/regex/)`
    // sola matchea el MENSAJE de cualquier Error, así que un
    // `throw new Error('...pdf...')` (500, no 400) la hubiera pasado igual
    // (Finding I3 de la revisión).
    await expect(
      service.subir('64f000000000000000000001', 'malo.pdf', Buffer.from('x')),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.subir('64f000000000000000000001', 'malo.pdf', Buffer.from('x')),
    ).rejects.toThrow(/\.pdf/);
  });

  it('lista las piezas de esa página y solo esas', async () => {
    await service.subir('64f000000000000000000001', 'a.svg', svgBuffer);
    await service.subir('64f000000000000000000002', 'b.svg', svgBuffer);
    const lista = await service.listar('64f000000000000000000001');
    expect(lista).toHaveLength(1);
  });

  // Minor de la revisión: filtrar por "no es .json" (en vez de por
  // extensión ACEPTADA) dejaba pasar cualquier otra cosa que cayera en la
  // carpeta — un `.DS_Store` salía como pieza con `id: ""` y un `README`
  // sin extensión con `id: "READM"` (`lastIndexOf('.')` devuelve -1).
  it('listar() ignora archivos sueltos sin extensión aceptada (.DS_Store, README)', async () => {
    const pieza = await service.subir('64f000000000000000000001', 'a.svg', svgBuffer);
    const dir = join(process.env.ASSETS_DIR as string, '_piezas', '64f000000000000000000001');
    await writeFile(join(dir, '.DS_Store'), 'basura');
    await writeFile(join(dir, 'README'), 'basura');

    const lista = await service.listar('64f000000000000000000001');

    expect(lista).toHaveLength(1);
    expect(lista[0].id).toBe(pieza.id);
  });

  it('borra una pieza que nadie usa', async () => {
    const pieza = await service.subir('64f000000000000000000001', 'a.svg', svgBuffer);
    findByIdMock.mockResolvedValue(paginaSinCapas());
    await service.borrar('64f000000000000000000001', pieza.id);
    expect(existsSync(pieza.archivo)).toBe(false);
  });

  it('409 al borrar una pieza que una capa referencia (en CUALQUIER formato), y no borra el archivo', async () => {
    const pieza = await service.subir('64f000000000000000000001', 'a.svg', svgBuffer);
    findByIdMock.mockResolvedValue(paginaConCapaQueUsa(pieza.archivo));
    await expect(
      service.borrar('64f000000000000000000001', pieza.id),
    ).rejects.toThrow(ConflictException);
    expect(existsSync(pieza.archivo)).toBe(true);
  });

  // Minor de la revisión: comparar `capa.archivo === archivo` por igualdad
  // de string exacta se rompe si el editor guarda la ruta en una FORMA
  // distinta (relativa en vez de absoluta) aunque apunte al mismo archivo.
  // `pieza.archivo` que devuelve `subir()` siempre es absoluto — acá se
  // guarda la ruta de la capa en forma RELATIVA a `process.cwd()` a
  // propósito, para que solo `resolve()` de los dos lados haga que
  // matcheen.
  it('409 también si la capa referencia el mismo archivo en otra forma de path (resolve)', async () => {
    const pieza = await service.subir('64f000000000000000000001', 'a.svg', svgBuffer);
    const formaRelativa = relative(process.cwd(), pieza.archivo);
    findByIdMock.mockResolvedValue(paginaConCapaQueUsa(formaRelativa));
    await expect(
      service.borrar('64f000000000000000000001', pieza.id),
    ).rejects.toThrow(ConflictException);
    expect(existsSync(pieza.archivo)).toBe(true);
  });

  // Finding I1 de la revisión: antes del fix, un viewBox con offsets
  // negativos escribía el archivo Y TIRABA DESPUÉS — la pieza quedaba a
  // medio subir en disco (sin sidecar) y encima la excepción era un
  // `Error` plano (500, no el 400 que este punto de diseño exige).
  describe('Finding I1 — un SVG que no se puede parsear', () => {
    it('rechaza la subida con 400 y no deja nada en disco', async () => {
      await expect(
        service.subir('64f000000000000000000001', 'malo.svg', svgViewboxNegativo),
      ).rejects.toThrow(BadRequestException);

      const lista = await service.listar('64f000000000000000000001');
      expect(lista).toHaveLength(0);
    });

    // Simula una pieza que YA quedó en ese estado (escrita por otra vía, o
    // por este mismo bug antes del fix) — `listar()` tiene que sobrevivirla,
    // no tumbar la biblioteca entera de la página.
    it('listar() degrada a "sin dimensiones" en vez de romper el listado entero', async () => {
      const buena = await service.subir('64f000000000000000000001', 'buena.svg', svgBuffer);

      const dir = join(process.env.ASSETS_DIR as string, '_piezas', '64f000000000000000000001');
      const idRoto = randomUUID();
      await writeFile(join(dir, `${idRoto}.svg`), svgViewboxNegativo);
      await writeFile(
        join(dir, `${idRoto}.json`),
        JSON.stringify({ nombre_original: 'rota.svg' }),
      );

      const lista = await service.listar('64f000000000000000000001');

      expect(lista).toHaveLength(2);
      const rota = lista.find((p) => p.id === idRoto);
      expect(rota?.ancho).toBeUndefined();
      expect(rota?.nombre_original).toBe('rota.svg');
      const buenaEnLista = lista.find((p) => p.id === buena.id);
      expect(buenaEnLista?.ancho).toBe(100);
    });

    it('listar() degrada al nombre de archivo si el sidecar está corrupto', async () => {
      const dir = join(process.env.ASSETS_DIR as string, '_piezas', '64f000000000000000000001');
      await mkdir(dir, { recursive: true });
      const id = randomUUID();
      await writeFile(join(dir, `${id}.svg`), svgBuffer);
      await writeFile(join(dir, `${id}.json`), '{esto no es json valido');

      const lista = await service.listar('64f000000000000000000001');

      expect(lista).toHaveLength(1);
      expect(lista[0].nombre_original).toBe(`${id}.svg`);
    });
  });

  // Finding I2 de la revisión: paginaId/piezaId viajan de un parámetro de
  // URL directo a un `join()` de filesystem sin validar — un id con
  // "../../../fuera" escapaba del assets root (verificado contra el
  // servicio compilado). `subir`/`listar` no llaman a `findById` a
  // propósito (ver el diseño del punto 1), así que la validación de forma
  // de ObjectId que las demás rutas obtienen gratis por Mongoose acá tiene
  // que ser explícita.
  describe('Finding I2 — ids de filesystem sin validar', () => {
    it('subir() rechaza un paginaId que no es un ObjectId válido, sin tocar el filesystem', async () => {
      await expect(
        service.subir('../../../fuera', 'a.svg', svgBuffer),
      ).rejects.toThrow(BadRequestException);

      // La validación corre ANTES del `mkdir` — si esto no lanzara, el
      // primer efecto observable sería la creación de `_piezas/` (con o
      // sin escape, según cómo Node normalice el `join`). Que no exista en
      // absoluto prueba que la excepción cortó antes de tocar el disco.
      expect(existsSync(join(process.env.ASSETS_DIR as string, '_piezas'))).toBe(false);
    });

    it('listar() rechaza un paginaId que no es un ObjectId válido', async () => {
      await expect(service.listar('no-es-un-object-id')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('borrar() rechaza un paginaId que no es un ObjectId válido, sin llamar a findById', async () => {
      await expect(
        service.borrar('../../../fuera', randomUUID()),
      ).rejects.toThrow(BadRequestException);
      expect(findByIdMock).not.toHaveBeenCalled();
    });

    it('borrar() rechaza un piezaId que no tiene forma de uuid (path traversal incluido)', async () => {
      await expect(
        service.borrar('64f000000000000000000001', '../../../fuera'),
      ).rejects.toThrow(BadRequestException);
      expect(findByIdMock).not.toHaveBeenCalled();
    });
  });
});
