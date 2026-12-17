import {
  BadRequestException,
  INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { CapasController } from './capas.controller';
import { CapasService } from './capas.service';

const contenido = {
  id: 'c1', nombre: 'Video', visible: true, bloqueada: false,
  x: 0, y: 0, w: 1080, h: 1920, tipo: 'contenido', ajuste: 'contener',
};
const titulo = {
  id: 't1', nombre: 'Título', visible: true, bloqueada: false,
  x: 60, y: 1400, w: 960, h: 130, tipo: 'titulo',
  fuente: './assets/default/DejaVuSans-Bold.ttf',
  tamano: 52, color: 'white', anchor: 'abajo', align: 'izquierda',
};

describe('CapasController', () => {
  let controller: CapasController;
  const obtenerMock = jest.fn();
  const guardarMock = jest.fn();
  const copiarDesdeMock = jest.fn();

  beforeEach(async () => {
    obtenerMock.mockReset();
    guardarMock.mockReset();
    copiarDesdeMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [CapasController],
      providers: [
        {
          provide: CapasService,
          useValue: { obtener: obtenerMock, guardar: guardarMock, copiarDesde: copiarDesdeMock },
        },
      ],
    }).compile();

    controller = module.get<CapasController>(CapasController);
  });

  describe('GET', () => {
    it('delega en CapasService.obtener con el id y el formato', async () => {
      obtenerMock.mockResolvedValue({
        capas: [contenido, titulo],
        canonical_width: 1080,
        canonical_height: 1920,
      });

      const result = await controller.obtener('pagina-1', 'vertical');

      expect(result.capas).toHaveLength(2);
      expect(obtenerMock).toHaveBeenCalledWith('pagina-1', 'vertical');
    });

    it('rechaza un formato fuera de los siete buckets con BadRequestException antes de llamar al service', async () => {
      await expect(controller.obtener('pagina-1', 'diagonal')).rejects.toThrow(
        BadRequestException,
      );
      expect(obtenerMock).not.toHaveBeenCalled();
    });

    // Restricción #1 de la Task 3: el editor opera sobre los 7 buckets, no
    // solo los 4 físicos de FORMATOS_VALIDOS (linea-grafica.controller.ts).
    // Sin este test, "ventana_horizontal" quedaría inalcanzable en silencio
    // si alguien reusara esa constante más chica acá.
    it.each(['vertical', 'horizontal', 'square', 'vertical_foto', 'ventana_horizontal', 'ventana_square', 'ventana_foto'])(
      'acepta el bucket "%s" (uno de los siete, no solo los 4 físicos)',
      async (formato) => {
        obtenerMock.mockResolvedValue({ capas: [], canonical_width: 1, canonical_height: 1 });
        await expect(controller.obtener('pagina-1', formato)).resolves.toBeDefined();
        expect(obtenerMock).toHaveBeenCalledWith('pagina-1', formato);
      },
    );
  });

  describe('PUT — delegación', () => {
    it('delega en CapasService.guardar con el id, el formato y las capas del DTO', async () => {
      guardarMock.mockResolvedValue({
        capas: [contenido, titulo],
        capas_editadas_en: new Date('2026-08-30T12:00:00Z'),
      });

      const result = await controller.guardar('pagina-1', 'vertical', {
        capas: [contenido, titulo],
      } as unknown as Record<string, unknown>);

      expect(result.capas_editadas_en).toBeInstanceOf(Date);
      expect(guardarMock).toHaveBeenCalledWith('pagina-1', 'vertical', [contenido, titulo]);
    });

    it('rechaza un formato inválido con BadRequestException antes de llamar al service', async () => {
      await expect(
        controller.guardar('pagina-1', 'diagonal', { capas: [contenido, titulo] } as unknown as Record<string, unknown>),
      ).rejects.toThrow(BadRequestException);
      expect(guardarMock).not.toHaveBeenCalled();
    });
  });

  describe('POST copiar-desde (Task 5)', () => {
    it('delega en CapasService.copiarDesde con el id, el formato destino y el origen', async () => {
      copiarDesdeMock.mockResolvedValue({
        capas: [contenido, titulo],
        canonical_width: 1920,
        canonical_height: 1080,
        capas_editadas_en: new Date('2026-08-30T12:00:00Z'),
      });

      const result = await controller.copiarDesde('pagina-1', 'horizontal', 'vertical');

      expect(result.capas_editadas_en).toBeInstanceOf(Date);
      expect(copiarDesdeMock).toHaveBeenCalledWith('pagina-1', 'horizontal', 'vertical');
    });

    it('rechaza un formato DESTINO inválido con BadRequestException antes de llamar al service', async () => {
      await expect(
        controller.copiarDesde('pagina-1', 'diagonal', 'vertical'),
      ).rejects.toThrow(BadRequestException);
      expect(copiarDesdeMock).not.toHaveBeenCalled();
    });

    it('rechaza un formato ORIGEN inválido con BadRequestException antes de llamar al service', async () => {
      await expect(
        controller.copiarDesde('pagina-1', 'vertical', 'diagonal'),
      ).rejects.toThrow(BadRequestException);
      expect(copiarDesdeMock).not.toHaveBeenCalled();
    });

    // El brief pide explícitamente un test que verifique el 404 cuando el
    // origen no existe — acá se prueba que el controller PROPAGA lo que
    // tira el service (buscarFormato ya sabe distinguir origen/destino),
    // no que lo reimplemente.
    it('propaga el 404 del service cuando el formato origen no existe en la página', async () => {
      copiarDesdeMock.mockRejectedValue(
        new NotFoundException('La página Test no tiene el formato square.'),
      );

      await expect(
        controller.copiarDesde('pagina-1', 'vertical', 'square'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // Restricción #2 de la Task 3: el PUT tiene que rechazar con 400 CUALQUIER
  // clave desconocida en el body (no solo "animacion" a mano en
  // validarCapas) — el ValidationPipe GLOBAL de main.ts (`whitelist: true`,
  // SIN `forbidNonWhitelisted`) ya la habría descartado en silencio antes
  // de que este controller la viera, así que la única forma real de probar
  // esto es un boot real con el MISMO pipe global que main.ts — un test
  // unitario que llama a `controller.guardar()` directo nunca pasa por
  // ningún pipe.
  describe('PUT — forbidNonWhitelisted por ruta (Restricción #2)', () => {
    let app: INestApplication;
    let baseUrl: string;

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        controllers: [CapasController],
        providers: [
          { provide: CapasService, useValue: { obtener: obtenerMock, guardar: guardarMock } },
        ],
      }).compile();

      app = moduleRef.createNestApplication();
      // Espejo EXACTO de la config global de main.ts.
      app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
      await app.init();
      await app.listen(0);
      const address = app.getHttpServer().address();
      baseUrl = `http://127.0.0.1:${address.port}`;
    });

    afterAll(async () => {
      await app.close();
    });

    beforeEach(() => {
      guardarMock.mockReset();
      guardarMock.mockResolvedValue({
        capas: [contenido, titulo],
        capas_editadas_en: new Date(),
      });
    });

    it('responde 400 cuando una capa trae "animacion", pese al whitelist global silencioso', async () => {
      const res = await fetch(`${baseUrl}/paginas/pagina-1/linea-grafica/vertical`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          capas: [contenido, { ...titulo, animacion: { tipo: 'fade' } }],
        }),
      });

      expect(res.status).toBe(400);
      const body = (await res.json()) as { message: string[] | string };
      const mensaje = Array.isArray(body.message) ? body.message.join(' ') : body.message;
      expect(mensaje).toMatch(/animacion/);
      expect(guardarMock).not.toHaveBeenCalled();
    });

    it('responde 200 y delega al service con un payload limpio', async () => {
      const res = await fetch(`${baseUrl}/paginas/pagina-1/linea-grafica/vertical`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ capas: [contenido, titulo] }),
      });

      expect(res.status).toBe(200);
      expect(guardarMock).toHaveBeenCalledWith('pagina-1', 'vertical', [contenido, titulo]);
    });
  });
});
