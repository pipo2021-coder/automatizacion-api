import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import { ColumnistasController } from './columnistas.controller';
import { ColumnistasService } from './columnistas.service';

// El resto de node:fs se deja real: el `FileInterceptor`/multer de la clase
// (evaluado al cargar el módulo del controller, no en el test) necesita
// mkdirSync real para preparar el directorio de subidas. Solo createReadStream
// se reemplaza, que es lo único que toca el endpoint bajo prueba.
jest.mock('node:fs', () => ({
  ...jest.requireActual('node:fs'),
  createReadStream: jest.fn(),
}));

// Cubre solo la garantía de seguridad del endpoint de foto: el chequeo de
// contención de path (`GET /columnistas/:id/foto`) no tenía ningún test que
// lo fijara — un refactor que sacara la barra final o invirtiera el orden de
// los resolve() pasaría toda la suite sin que nadie se entere.
describe('ColumnistasController', () => {
  let controller: ColumnistasController;
  const obtenerMock = jest.fn();
  const uploadDirOriginal = process.env.UPLOAD_DIR;

  beforeEach(async () => {
    obtenerMock.mockReset();
    (fs.createReadStream as jest.Mock).mockReset();
    process.env.UPLOAD_DIR = '/app/uploads';

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ColumnistasController],
      providers: [
        {
          provide: ColumnistasService,
          useValue: {
            crear: jest.fn(),
            listar: jest.fn(),
            obtener: obtenerMock,
            actualizar: jest.fn(),
            desactivar: jest.fn(),
          },
        },
      ],
    }).compile();

    controller = module.get<ColumnistasController>(ColumnistasController);
  });

  afterEach(() => {
    if (uploadDirOriginal === undefined) {
      delete process.env.UPLOAD_DIR;
    } else {
      process.env.UPLOAD_DIR = uploadDirOriginal;
    }
  });

  describe('GET :id/foto', () => {
    function fakeResponse() {
      return {
        setHeader: jest.fn(),
        headersSent: false,
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
        end: jest.fn(),
      } as unknown as import('express').Response;
    }

    function fakeStream() {
      const stream = new EventEmitter() as unknown as fs.ReadStream;
      (stream as unknown as { pipe: jest.Mock }).pipe = jest.fn();
      return stream;
    }

    it('rechaza un foto_path fuera del directorio de subidas (traversal) sin abrir el archivo', async () => {
      obtenerMock.mockResolvedValue({ foto_path: '/etc/passwd' });

      await expect(controller.foto('c1', fakeResponse())).rejects.toBeInstanceOf(
        NotFoundException,
      );
      // Lo que importa de verdad: que nunca se llegó a intentar abrir el
      // archivo. Que la excepción se haya tirado no prueba eso por sí sola.
      expect(fs.createReadStream).not.toHaveBeenCalled();
    });

    // Justifica la barra final agregada al comparar prefijos: sin ella,
    // "/app/uploads-malicioso" pasaría el chequeo por compartir el prefijo
    // literal "/app/uploads" con la raíz real.
    it('rechaza un directorio hermano que comparte el prefijo de la raíz', async () => {
      obtenerMock.mockResolvedValue({ foto_path: '/app/uploads-malicioso/x.png' });

      await expect(controller.foto('c1', fakeResponse())).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(fs.createReadStream).not.toHaveBeenCalled();
    });

    it('sirve un foto_path legítimo dentro de la raíz', async () => {
      obtenerMock.mockResolvedValue({ foto_path: '/app/uploads/foto.png' });
      const stream = fakeStream();
      (fs.createReadStream as jest.Mock).mockReturnValue(stream);
      const res = fakeResponse();

      await controller.foto('c1', res);

      expect(fs.createReadStream).toHaveBeenCalledWith('/app/uploads/foto.png');
      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'image/png');
      expect(res.setHeader).toHaveBeenCalledWith('Content-Disposition', 'inline');
      expect((stream as unknown as { pipe: jest.Mock }).pipe).toHaveBeenCalledWith(res);
    });
  });
});
