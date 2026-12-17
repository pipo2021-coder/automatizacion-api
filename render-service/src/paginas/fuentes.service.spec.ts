import { BadRequestException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { FuentesService } from './fuentes.service';
import { PaginasService } from './paginas.service';

// Estas rutas son el corazón del contrato con el front: `capa.fuente` se
// resuelve con `existsSync(ruta)` TAL CUAL, sin join ni resolve, así que lo
// que devuelva este service tiene que ser el mismo string, byte por byte. Si
// alguien mete una normalización, el selector del editor guarda un valor que
// el render no resuelve y la página sale con la fuente por defecto.
const RUTA_PROPIA = 'assets/Radar Illimani/fuente.ttf';
const RUTA_BIBLIOTECA = 'assets/_fuentes-google/Poppins-bold.ttf';

function paginaCon(...rutas: string[]) {
  return {
    _id: 'p1',
    nombre: 'Radar Illimani',
    overlay_formats: [
      {
        aspect_ratio: 'vertical',
        capas: rutas.map((fuente, i) => ({
          id: `t${i}`,
          tipo: 'titulo',
          nombre: 'Titular',
          fuente,
        })),
      },
    ],
  };
}

// --- A2/A4: subir y borrar, contra disco REAL -------------------------
// A diferencia del listado (que usa deps mockeadas), acá el punto es lo que
// pasa en el filesystem y con opentype de verdad: una fuente inválida no
// tiene que dejar nada escrito, y un duplicado se detecta por bytes.
describe('FuentesService — subir y borrar', () => {
  const FUENTE_REAL = join(__dirname, '..', '..', 'assets', 'default', 'DejaVuSans-Bold.ttf');
  const temporales: string[] = [];
  const findAllMock = jest.fn();
  let servicio: FuentesService;
  let assetsDir: string;

  beforeEach(async () => {
    assetsDir = await mkdtemp(join(tmpdir(), 'fuentes-'));
    temporales.push(assetsDir);
    process.env.ASSETS_DIR = assetsDir;
    findAllMock.mockReset().mockResolvedValue([]);
    // Sin deps inyectadas: se usan las REALES (disco + opentype), que es lo
    // que estos tests existen para probar.
    servicio = new FuentesService({
      findById: jest.fn(),
      findAllConCapas: findAllMock,
    } as unknown as PaginasService);
  });

  afterAll(async () => {
    delete process.env.ASSETS_DIR;
    for (const dir of temporales) await rm(dir, { recursive: true, force: true });
  });

  it('sube una fuente real y devuelve su familia, estilo y peso', async () => {
    const fuente = await servicio.subir('DejaVu.ttf', await readFile(FUENTE_REAL));

    expect(fuente.familia).toBe('DejaVu Sans');
    expect(fuente.peso).toBe(700);
    expect(fuente.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(existsSync(fuente.ruta)).toBe(true);
  });

  it('la fuente subida aparece en el listado, con su id', async () => {
    const subida = await servicio.subir('DejaVu.ttf', await readFile(FUENTE_REAL));
    const findById = jest.fn().mockResolvedValue({ overlay_formats: [] });
    const conPagina = new FuentesService({
      findById, findAllConCapas: findAllMock,
    } as unknown as PaginasService);

    const listado = await conPagina.listar('p1');

    expect(listado.find((f) => f.ruta === subida.ruta)?.id).toBe(subida.id);
  });

  it('rechaza una extensión que no es de fuente', async () => {
    await expect(servicio.subir('logo.svg', Buffer.from('<svg/>'))).rejects.toThrow(
      BadRequestException,
    );
  });

  // Cualquiera puede renombrar un .zip a .ttf. Lo importante no es el 400:
  // es que NO quede nada escrito, porque una fuente rota en la biblioteca no
  // se nota hasta que alguien la elige y el render falla.
  it('un archivo que no es una fuente da 400 y no deja nada en disco', async () => {
    await expect(
      servicio.subir('falsa.ttf', Buffer.from('esto no es una fuente')),
    ).rejects.toThrow(BadRequestException);

    expect(existsSync(join(assetsDir, '_fuentes-subidas'))).toBe(false);
  });

  it('rechaza un duplicado por contenido y dice cuál es la que ya está', async () => {
    const bytes = await readFile(FUENTE_REAL);
    const primera = await servicio.subir('DejaVu.ttf', bytes);

    // Mismo contenido, otro nombre: sigue siendo la misma tipografía. Y el
    // mensaje nombra la fuente como la subió una persona ("DejaVu.ttf"), no
    // por su nombre en disco, que es un uuid y no le dice nada a nadie.
    await expect(servicio.subir('OtroNombre.ttf', bytes)).rejects.toThrow(
      /DejaVu\.ttf/,
    );
    expect(basename(primera.ruta)).not.toMatch(/DejaVu/);
  });

  it('borra una fuente subida y su sidecar', async () => {
    const fuente = await servicio.subir('DejaVu.ttf', await readFile(FUENTE_REAL));

    await servicio.borrar(fuente.id!);

    expect(existsSync(fuente.ruta)).toBe(false);
    expect(existsSync(join(assetsDir, '_fuentes-subidas', `${fuente.id}.json`))).toBe(false);
  });

  // Mismo criterio que DELETE de una pieza, con el alcance más grande: una
  // pieza es de UNA página, una fuente es de toda la red.
  it('409 si alguna página la usa, y no la borra', async () => {
    const fuente = await servicio.subir('DejaVu.ttf', await readFile(FUENTE_REAL));
    findAllMock.mockResolvedValue([
      { nombre: 'Radar Illimani', overlay_formats: [{ capas: [{ tipo: 'titulo', fuente: fuente.ruta }] }] },
      { nombre: 'Otra', overlay_formats: [{ capas: [{ tipo: 'titulo', fuente: '/otra.ttf' }] }] },
    ]);

    await expect(servicio.borrar(fuente.id!)).rejects.toThrow(/Radar Illimani/);
    expect(existsSync(fuente.ruta)).toBe(true);
  });

  it('404 al borrar una fuente curada: no tiene id y no se borra por acá', async () => {
    await expect(servicio.borrar(randomUUID())).rejects.toThrow(NotFoundException);
  });

  it('rechaza un id que no tiene forma de uuid, sin tocar el disco', async () => {
    await expect(servicio.borrar('../../etc/passwd')).rejects.toThrow(BadRequestException);
  });
});

describe('FuentesService', () => {
  let service: FuentesService;
  const findById = jest.fn();
  const paginasService = { findById } as unknown as PaginasService;

  // La biblioteca compartida y la lectura de familia se inyectan para no
  // depender del disco real en un test unitario.
  const listarBiblioteca = jest.fn<string[], []>();
  const leerMetadatos = jest.fn<
    { familia: string; subfamilia: string; peso: number; italica: boolean } | undefined,
    [string]
  >();
  const tamanoDe = jest.fn<number | undefined, [string]>();

  beforeEach(() => {
    findById.mockReset();
    listarBiblioteca.mockReset().mockReturnValue([RUTA_BIBLIOTECA]);
    leerMetadatos.mockReset().mockImplementation((r) => ({
      familia: `Familia de ${r}`,
      subfamilia: 'Bold',
      peso: 700,
      italica: false,
    }));
    tamanoDe.mockReset().mockReturnValue(1234);
    service = new FuentesService(paginasService, {
      listarBiblioteca,
      leerMetadatos,
      tamanoDe,
    });
  });

  describe('listar', () => {
    it('devuelve la ruta idéntica a la guardada en capa.fuente', async () => {
      findById.mockResolvedValue(paginaCon(RUTA_PROPIA));

      const fuentes = await service.listar('p1');

      expect(fuentes.map((f) => f.ruta)).toContain(RUTA_PROPIA);
    });

    // DISCRIMINANTE: la ruta canónica sobrevive a un `join()` sin cambiar, así
    // que un test con ella pasaría igual CON la normalización puesta. Esta
    // ruta no: `join('./assets/A/f.ttf')` devuelve 'assets/A/f.ttf'. Si
    // alguien mete un join/resolve/normalize, este test es el que se cae.
    it('no normaliza la ruta: la devuelve tal como está guardada', async () => {
      findById.mockResolvedValue(paginaCon('./assets/Medio/f.ttf'));

      const fuentes = await service.listar('p1');

      expect(fuentes.map((f) => f.ruta)).toContain('./assets/Medio/f.ttf');
    });

    it('incluye SIEMPRE la fuente propia, aunque no esté en la biblioteca', async () => {
      findById.mockResolvedValue(paginaCon('assets/Medio Raro/propia.ttf'));

      const fuentes = await service.listar('p1');

      expect(fuentes.map((f) => f.ruta)).toContain('assets/Medio Raro/propia.ttf');
    });

    it('suma la biblioteca compartida', async () => {
      findById.mockResolvedValue(paginaCon(RUTA_PROPIA));

      const fuentes = await service.listar('p1');

      expect(fuentes.map((f) => f.ruta)).toEqual(
        expect.arrayContaining([RUTA_PROPIA, RUTA_BIBLIOTECA]),
      );
    });

    it('no repite una fuente que está en la página y en la biblioteca', async () => {
      findById.mockResolvedValue(paginaCon(RUTA_BIBLIOTECA));

      const rutas = (await service.listar('p1')).map((f) => f.ruta);

      expect(rutas.filter((r) => r === RUTA_BIBLIOTECA)).toHaveLength(1);
    });

    it('una fuente ilegible no tumba el listado: cae al nombre del archivo', async () => {
      findById.mockResolvedValue(paginaCon(RUTA_PROPIA));
      leerMetadatos.mockReturnValue(undefined);

      const fuentes = await service.listar('p1');

      expect(fuentes.find((f) => f.ruta === RUTA_PROPIA)?.familia).toBe('fuente.ttf');
    });

    it('una fuente ilegible sale con estilo Regular y peso 400, sin romper el orden', async () => {
      findById.mockResolvedValue(paginaCon(RUTA_PROPIA));
      leerMetadatos.mockReturnValue(undefined);

      const fuente = (await service.listar('p1')).find((f) => f.ruta === RUTA_PROPIA);

      expect(fuente).toMatchObject({ subfamilia: 'Regular', peso: 400, italica: false });
    });

    it('expone familia, estilo, peso y cursiva de cada fuente', async () => {
      findById.mockResolvedValue(paginaCon(RUTA_PROPIA));
      leerMetadatos.mockReturnValue({
        familia: 'Alegreya',
        subfamilia: 'Black Italic',
        peso: 900,
        italica: true,
      });

      const fuente = (await service.listar('p1'))[0];

      expect(fuente).toMatchObject({
        familia: 'Alegreya',
        subfamilia: 'Black Italic',
        peso: 900,
        italica: true,
      });
    });

    // macOS deja estos al copiar a la NAS. Son 4 KB que no son una fuente:
    // elegir uno hace fallar el render. Hasta hoy los filtraba el frontend.
    it('no lista los resource forks `._*` de macOS', async () => {
      findById.mockResolvedValue(paginaCon(RUTA_PROPIA));
      listarBiblioteca.mockReturnValue([
        RUTA_BIBLIOTECA,
        'assets/_fuentes-google/._Poppins-bold.ttf',
      ]);

      const rutas = (await service.listar('p1')).map((f) => f.ruta);

      expect(rutas).toContain(RUTA_BIBLIOTECA);
      expect(rutas).not.toContain('assets/_fuentes-google/._Poppins-bold.ttf');
    });

    // El filtro es por nombre de archivo, no por la ruta entera: un medio
    // llamado "._algo" no existe, pero un directorio con un punto sí puede.
    it('el filtro mira el nombre del archivo, no la ruta', async () => {
      findById.mockResolvedValue(paginaCon(RUTA_PROPIA));
      listarBiblioteca.mockReturnValue(['assets/_fuentes-google/Poppins-bold.ttf']);

      const rutas = (await service.listar('p1')).map((f) => f.ruta);

      expect(rutas).toContain('assets/_fuentes-google/Poppins-bold.ttf');
    });

    // La garantía de arriba ("las propias NUNCA se filtran") tiene que
    // sobrevivir al filtro nuevo: si el `.zip` de una página trajo un `._`,
    // sacarlo del listado le haría perder la tipografía configurada.
    it('una fuente PROPIA se lista aunque empiece con `._`', async () => {
      findById.mockResolvedValue(paginaCon('assets/Medio/._rara.ttf'));

      const rutas = (await service.listar('p1')).map((f) => f.ruta);

      expect(rutas).toContain('assets/Medio/._rara.ttf');
    });

    it('devuelve el tamaño en bytes', async () => {
      findById.mockResolvedValue(paginaCon(RUTA_PROPIA));
      tamanoDe.mockReturnValue(4096);

      const fuentes = await service.listar('p1');

      expect(fuentes[0].tamano_bytes).toBe(4096);
    });
  });

});
