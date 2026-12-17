import {
  BadRequestException,
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { RequestMethod } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';
import { HttpService } from '@nestjs/axios';
import { AxiosResponse } from 'axios';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import { of, throwError } from 'rxjs';
import type { Response } from 'express';
import FormData from 'form-data';
import { PERMISOS_KEY } from '../auth/permisos.decorator';
import { PermisosGuard } from '../auth/permisos.guard';
import { RolesGuard } from '../auth/roles.guard';
import { CapasController } from './capas.controller';

jest.mock('node:fs', () => ({
  createReadStream: jest.fn(),
}));

describe('CapasController', () => {
  let controller: CapasController;

  const httpMock = {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    delete: jest.fn(),
  };

  const configGetMock = jest.fn((clave: string) => {
    if (clave === 'RENDER_SERVICE_URL') return 'http://render-service';
    if (clave === 'RENDER_SERVICE_ROOT') return '/shared';
    return undefined;
  });

  const dto = { capas: [{ id: 'a', tipo: 'contenido' }] };

  function fakeResponse() {
    return {
      setHeader: jest.fn(),
      headersSent: false,
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
      end: jest.fn(),
      send: jest.fn(),
    } as unknown as Response;
  }

  function fakeStream() {
    const stream = new EventEmitter() as unknown as fs.ReadStream;
    (stream as unknown as { pipe: jest.Mock }).pipe = jest.fn();
    return stream;
  }

  beforeEach(async () => {
    httpMock.get.mockReset();
    httpMock.post.mockReset();
    httpMock.put.mockReset();
    httpMock.delete.mockReset();
    configGetMock.mockClear();
    (fs.createReadStream as jest.Mock).mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [CapasController],
      providers: [
        { provide: HttpService, useValue: httpMock },
        { provide: ConfigService, useValue: { get: configGetMock } },
      ],
    }).compile();

    controller = module.get<CapasController>(CapasController);
  });

  // --- Control de acceso -----------------------------------------------

  // Desde el 2026-09-02 el editor lo usa el permiso `render`, no solo un
  // admin. La metadata de la CLASE es lo que hace que un método nuevo nazca
  // restringido en vez de abierto.
  it('todo el controller exige el permiso render (metadata de la clase)', () => {
    expect(Reflect.getMetadata(PERMISOS_KEY, CapasController)).toEqual(['render']);
  });

  // La aserción de arriba solo prueba que la metadata existe — no que algo
  // la use de verdad. Esta ronda instancia los guards REALES (no mockeados)
  // con un Reflector real, que es lo único que prueba la herencia
  // [handler, class].
  describe('los guards reales de NestJS aplican la metadata', () => {
    const reflector = new Reflector();
    const permisos = new PermisosGuard(reflector);
    const roles = new RolesGuard(reflector);

    function contextoPara(
      user: { rol: string; permisos?: string[] },
      handler: unknown = CapasController.prototype.obtener,
    ): ExecutionContext {
      return {
        getHandler: () => handler,
        getClass: () => CapasController,
        switchToHttp: () => ({ getRequest: () => ({ user }) }),
      } as unknown as ExecutionContext;
    }

    it('deja pasar a un usuario con permiso render', () => {
      expect(
        permisos.canActivate(contextoPara({ rol: 'regular', permisos: ['render'] })),
      ).toBe(true);
    });

    it('rechaza a uno que solo tiene prensa', () => {
      expect(() =>
        permisos.canActivate(contextoPara({ rol: 'regular', permisos: ['prensa'] })),
      ).toThrow(ForbiddenException);
    });

    it('deja pasar a un admin sin mirarle los permisos', () => {
      expect(permisos.canActivate(contextoPara({ rol: 'admin' }))).toBe(true);
    });

    // Un token emitido antes de que existiera `permisos` no trae el campo:
    // se trata como `[]` y hay que re-loguear. No hay migración de tokens.
    it('rechaza un token viejo sin permisos', () => {
      expect(() => permisos.canActivate(contextoPara({ rol: 'regular' }))).toThrow(
        ForbiddenException,
      );
    });

    // La ÚNICA excepción del controller: la biblioteca de fuentes es de toda
    // la red. Si alguien le saca este `@Roles('admin')`, este test se cae.
    describe('borrar una fuente sigue siendo admin-only', () => {
      const contextoBorrar = (user: { rol: string; permisos?: string[] }) =>
        contextoPara(user, CapasController.prototype.borrarFuente);

      it('un usuario render pasa el permiso pero lo frena el rol', () => {
        const ctx = contextoBorrar({ rol: 'regular', permisos: ['render'] });
        expect(permisos.canActivate(ctx)).toBe(true);
        expect(() => roles.canActivate(ctx)).toThrow(ForbiddenException);
      });

      it('un admin pasa los dos guards', () => {
        const ctx = contextoBorrar({ rol: 'admin' });
        expect(permisos.canActivate(ctx)).toBe(true);
        expect(roles.canActivate(ctx)).toBe(true);
      });

      // El resto de los métodos NO tiene metadata de roles, así que
      // RolesGuard los deja pasar: es lo que hace que la excepción sea de
      // este método y no del controller entero.
      it('el resto de los métodos no queda atrapado por RolesGuard', () => {
        expect(
          roles.canActivate(contextoPara({ rol: 'regular', permisos: ['render'] })),
        ).toBe(true);
      });
    });
  });

  // --- Propagación de errores -------------------------------------------

  it('propaga el 400 de render-service en vez de enmascararlo en un 500', async () => {
    // El brief da este test con `httpMock.put.mockRejectedValue(...)` — eso
    // asume que `httpMock.put` devuelve una Promise, pero HttpService
    // devuelve un Observable (`firstValueFrom` llama a `.subscribe`, no
    // acepta una Promise cruda: comprobado, revienta con "source.subscribe
    // is not a function" y deja una unhandled rejection colgada). Mismo
    // ajuste que ya usa `linea-grafica-client.spec.ts` para esta misma capa
    // (mockea HttpService directo) — `throwError` en vez de
    // `mockRejectedValue`, misma aserción exacta del brief.
    httpMock.put.mockReturnValue(
      throwError(() => ({
        response: { status: 400, data: { message: 'pila inválida' } },
      })),
    );
    await expect(controller.guardar('p1', 'vertical', dto)).rejects.toMatchObject({
      status: 400,
    });
  });

  it('cae a 500 solo cuando render-service ni siquiera respondió', async () => {
    httpMock.get.mockReturnValue(throwError(() => new Error('ECONNREFUSED')));
    await expect(controller.obtener('p1', 'vertical')).rejects.toMatchObject({
      status: 500,
    });
  });

  // --- Delegación por endpoint -------------------------------------------

  it('GET :id/linea-grafica/:formato delega en render-service', async () => {
    const data = { capas: [], canonical_width: 1080, canonical_height: 1920 };
    httpMock.get.mockReturnValue(of({ data } as AxiosResponse));

    const resultado = await controller.obtener('p1', 'vertical');

    expect(httpMock.get).toHaveBeenCalledWith(
      'http://render-service/paginas/p1/linea-grafica/vertical',
    );
    expect(resultado).toEqual(data);
  });

  it('PUT :id/linea-grafica/:formato reenvía el body crudo y devuelve la respuesta', async () => {
    const data = { capas: dto.capas, capas_editadas_en: '2026-08-31T00:00:00.000Z' };
    httpMock.put.mockReturnValue(of({ data } as AxiosResponse));

    const resultado = await controller.guardar('p1', 'vertical', dto);

    expect(httpMock.put).toHaveBeenCalledWith(
      'http://render-service/paginas/p1/linea-grafica/vertical',
      dto,
    );
    expect(resultado).toEqual(data);
  });

  it('POST :id/linea-grafica/:formato/copiar-desde/:origen delega con ambos formatos', async () => {
    const data = { capas: [], canonical_width: 1920, canonical_height: 1080 };
    httpMock.post.mockReturnValue(of({ data } as AxiosResponse));

    const resultado = await controller.copiarDesde('p1', 'horizontal', 'vertical');

    expect(httpMock.post).toHaveBeenCalledWith(
      'http://render-service/paginas/p1/linea-grafica/horizontal/copiar-desde/vertical',
      undefined,
    );
    expect(resultado).toEqual(data);
  });

  it('POST :id/linea-grafica/:formato/medir reenvía el body y devuelve el resultado', async () => {
    const body = { capaId: 'titulo-1', texto: 'Un titular' };
    const data = { lineas: ['Un titular'], fontSizePx: 52 };
    httpMock.post.mockReturnValue(of({ data } as AxiosResponse));

    const resultado = await controller.medir('p1', 'vertical', body);

    expect(httpMock.post).toHaveBeenCalledWith(
      'http://render-service/paginas/p1/linea-grafica/vertical/medir',
      body,
    );
    expect(resultado).toEqual(data);
  });

  describe('POST :id/linea-grafica/:formato/preview', () => {
    it('pide arraybuffer y propaga el Content-Type que mande render-service (NO lo fija)', async () => {
      const buffer = Buffer.from('bytes-de-jpeg');
      httpMock.post.mockReturnValue(
        of({
          data: buffer,
          headers: { 'content-type': 'image/jpeg' },
        } as unknown as AxiosResponse),
      );
      const res = fakeResponse();
      const body = { titular: 'x' };

      await controller.preview('p1', 'horizontal', body, res);

      expect(httpMock.post).toHaveBeenCalledWith(
        'http://render-service/paginas/p1/linea-grafica/horizontal/preview',
        body,
        { responseType: 'arraybuffer' },
      );
      // La aserción clave: el Content-Type es el que vino en la respuesta
      // (jpeg), no un valor fijo — si el código hardcodeara 'image/png'
      // (el bug de la Task 7), esta aserción fallaría con jpeg de muestra.
      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'image/jpeg');
      expect(res.send).toHaveBeenCalledWith(buffer);
    });

    it('decodifica el cuerpo de error binario para propagar el mensaje real', async () => {
      const cuerpoError = Buffer.from(
        JSON.stringify({ message: 'formato ventana_square no configurado' }),
      );
      httpMock.post.mockReturnValue(
        throwError(() => ({
          response: { status: 400, data: cuerpoError },
        })),
      );
      const res = fakeResponse();

      await expect(
        controller.preview('p1', 'ventana_square', {}, res),
      ).rejects.toMatchObject({
        status: 400,
        message: 'formato ventana_square no configurado',
      });
    });
  });

  describe('POST :id/piezas', () => {
    it('responde 400 si no llega archivo adjunto', async () => {
      await expect(
        controller.subirPieza('p1', undefined as unknown as Express.Multer.File),
      ).rejects.toThrow(BadRequestException);
      expect(httpMock.post).not.toHaveBeenCalled();
    });

    it('arma un FormData con el archivo y lo postea a render-service', async () => {
      const data = { id: 'pieza-1', archivo: 'assets/_piezas/p1/pieza-1.svg', nombre_original: 'logo.svg', bytes: 10 };
      httpMock.post.mockReturnValue(of({ data } as AxiosResponse));
      const archivo = {
        buffer: Buffer.from('<svg/>'),
        originalname: 'logo.svg',
        mimetype: 'image/svg+xml',
      } as Express.Multer.File;

      const resultado = await controller.subirPieza('p1', archivo);

      expect(resultado).toEqual(data);
      expect(httpMock.post).toHaveBeenCalledTimes(1);
      const [url, body, config] = httpMock.post.mock.calls[0];
      expect(url).toBe('http://render-service/paginas/p1/piezas');
      expect(body).toBeInstanceOf(FormData);
      expect(config).toMatchObject({ maxBodyLength: Infinity });
    });
  });

  it('GET :id/piezas delega y devuelve la lista', async () => {
    const data = [{ id: 'pieza-1', archivo: 'x', nombre_original: 'logo.svg', bytes: 1 }];
    httpMock.get.mockReturnValue(of({ data } as AxiosResponse));

    const resultado = await controller.listarPiezas('p1');

    expect(httpMock.get).toHaveBeenCalledWith(
      'http://render-service/paginas/p1/piezas',
    );
    expect(resultado).toEqual(data);
  });

  it('DELETE :id/piezas/:piezaId delega el borrado', async () => {
    httpMock.delete.mockReturnValue(of({ data: undefined } as AxiosResponse));

    await controller.borrarPieza('p1', 'pieza-1');

    expect(httpMock.delete).toHaveBeenCalledWith(
      'http://render-service/paginas/p1/piezas/pieza-1',
    );
  });

  describe('GET :id/piezas/:piezaId/archivo', () => {
    it('resuelve RENDER_SERVICE_ROOT + el archivo relativo, y streamea con Content-Type por extensión', async () => {
      httpMock.get.mockReturnValue(
        of({
          data: [
            {
              id: 'pieza-1',
              archivo: 'assets/_piezas/p1/pieza-1.svg',
              nombre_original: 'logo.svg',
              bytes: 10,
            },
          ],
        } as AxiosResponse),
      );
      const stream = fakeStream();
      (fs.createReadStream as jest.Mock).mockReturnValue(stream);
      const res = fakeResponse();

      await controller.archivoPieza('p1', 'pieza-1', res);

      expect(configGetMock).toHaveBeenCalledWith('RENDER_SERVICE_ROOT');
      expect(fs.createReadStream).toHaveBeenCalledWith(
        '/shared/assets/_piezas/p1/pieza-1.svg',
      );
      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'image/svg+xml');
      expect((stream as unknown as { pipe: jest.Mock }).pipe).toHaveBeenCalledWith(
        res,
      );
    });

    it('responde 404 si la pieza no está en la lista que devuelve render-service', async () => {
      httpMock.get.mockReturnValue(of({ data: [] } as AxiosResponse));

      await expect(
        controller.archivoPieza('p1', 'inexistente', fakeResponse()),
      ).rejects.toThrow(NotFoundException);
      expect(fs.createReadStream).not.toHaveBeenCalled();
    });
  });

  describe('GET :id/linea-grafica/:formato/capas/:capaId/archivo', () => {
    // El caso que motivó la ruta: una página armada con `.zip`, cuyas capas
    // `imagen` apuntan a los artboards (`assets/<Página>/FONDO VERTICAL.svg`)
    // y NO a la biblioteca de piezas — no tienen id de pieza, así que
    // `archivoPieza` no las puede servir y el editor las dibujaba vacías.
    const documento = {
      capas: [
        {
          id: 'fondo',
          tipo: 'imagen',
          nombre: 'Fondo',
          archivo: 'assets/Radar Illimani/FONDO VERTICAL.svg',
        },
        { id: 'titulo', tipo: 'titulo', nombre: 'Titular' },
      ],
      canonical_width: 1080,
      canonical_height: 1920,
    };

    // Los demás tests de este bloque llaman al MÉTODO, así que un error de
    // tipeo en el decorador les pasaría por al lado y el front recibiría 404
    // contra la URL del contrato. Se afirma la ruta real registrada en Nest.
    it('registra exactamente la ruta del contrato', () => {
      expect(
        Reflect.getMetadata(PATH_METADATA, CapasController.prototype.archivoDeCapa),
      ).toBe(':id/linea-grafica/:formato/capas/:capaId/archivo');
      expect(
        Reflect.getMetadata(METHOD_METADATA, CapasController.prototype.archivoDeCapa),
      ).toBe(RequestMethod.GET);
    });

    it('sirve el artboard del .zip que no está en la biblioteca de piezas', async () => {
      httpMock.get.mockReturnValue(of({ data: documento } as AxiosResponse));
      const stream = fakeStream();
      (fs.createReadStream as jest.Mock).mockReturnValue(stream);
      const res = fakeResponse();

      await controller.archivoDeCapa('p1', 'vertical', 'fondo', res);

      expect(httpMock.get).toHaveBeenCalledWith(
        'http://render-service/paginas/p1/linea-grafica/vertical',
      );
      expect(fs.createReadStream).toHaveBeenCalledWith(
        '/shared/assets/Radar Illimani/FONDO VERTICAL.svg',
      );
      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'image/svg+xml');
      expect((stream as unknown as { pipe: jest.Mock }).pipe).toHaveBeenCalledWith(
        res,
      );
    });

    it('sirve igual una capa que sí apunta a la biblioteca de piezas', async () => {
      httpMock.get.mockReturnValue(
        of({
          data: {
            ...documento,
            capas: [
              {
                id: 'logo',
                tipo: 'imagen',
                nombre: 'Logo',
                archivo: 'assets/_piezas/p1/8a7b.png',
              },
            ],
          },
        } as AxiosResponse),
      );
      (fs.createReadStream as jest.Mock).mockReturnValue(fakeStream());
      const res = fakeResponse();

      await controller.archivoDeCapa('p1', 'vertical', 'logo', res);

      expect(fs.createReadStream).toHaveBeenCalledWith(
        '/shared/assets/_piezas/p1/8a7b.png',
      );
      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'image/png');
    });

    it('404 si la capa no está en el documento', async () => {
      httpMock.get.mockReturnValue(of({ data: documento } as AxiosResponse));

      await expect(
        controller.archivoDeCapa('p1', 'vertical', 'inexistente', fakeResponse()),
      ).rejects.toThrow(NotFoundException);
      expect(fs.createReadStream).not.toHaveBeenCalled();
    });

    // Una capa de texto existe pero no tiene arte: 400 (el pedido no tiene
    // sentido) y no 404 (que haría pensar que la capa no está).
    it('400 si la capa existe pero no es de tipo imagen', async () => {
      httpMock.get.mockReturnValue(of({ data: documento } as AxiosResponse));

      await expect(
        controller.archivoDeCapa('p1', 'vertical', 'titulo', fakeResponse()),
      ).rejects.toThrow(BadRequestException);
      expect(fs.createReadStream).not.toHaveBeenCalled();
    });

    // A diferencia de `fuentes`, acá no hay lista blanca contra la cual
    // comparar: `archivo` es un string libre del documento de capas, y
    // `validarCapas` solo exige que el archivo EXISTA (nada le impide a un
    // admin guardar `../../etc/passwd`, que existe). La contención tiene que
    // ser por ruta resuelta contra el root compartido.
    it('rechaza una capa cuyo archivo se escapa de RENDER_SERVICE_ROOT', async () => {
      httpMock.get.mockReturnValue(
        of({
          data: {
            ...documento,
            capas: [
              {
                id: 'fondo',
                tipo: 'imagen',
                nombre: 'Fondo',
                archivo: '../../etc/passwd',
              },
            ],
          },
        } as AxiosResponse),
      );

      await expect(
        controller.archivoDeCapa('p1', 'vertical', 'fondo', fakeResponse()),
      ).rejects.toThrow(NotFoundException);
      expect(fs.createReadStream).not.toHaveBeenCalled();
    });
  });

  // A2/A4 del pedido del front (2026-09-02). Subir y borrar son GLOBALES
  // (la biblioteca es una para toda la red) pero viven en este controller
  // para heredar su `@Roles('admin')`.
  describe('subir y borrar fuentes', () => {
    it('las dos rutas nuevas quedan bajo el prefijo del controller', () => {
      expect(
        Reflect.getMetadata(PATH_METADATA, CapasController.prototype.subirFuente),
      ).toBe('fuentes');
      expect(
        Reflect.getMetadata(PATH_METADATA, CapasController.prototype.borrarFuente),
      ).toBe('fuentes/:fuenteId');
    });

    it('reenvía el archivo a render-service como multipart', async () => {
      httpMock.post.mockReturnValue(
        of({ data: { ruta: 'assets/_fuentes-subidas/u.ttf', id: 'u' } } as AxiosResponse),
      );

      await controller.subirFuente({
        originalname: 'Roboto.ttf',
        buffer: Buffer.from('bytes'),
      } as Express.Multer.File);

      const [url, form] = httpMock.post.mock.calls[0];
      expect(url).toBe('http://render-service/fuentes');
      expect(form).toBeInstanceOf(FormData);
    });

    it('sin archivo es 400 y no llama a render-service', async () => {
      await expect(
        controller.subirFuente(undefined as unknown as Express.Multer.File),
      ).rejects.toThrow(BadRequestException);
      expect(httpMock.post).not.toHaveBeenCalled();
    });

    it('delega el borrado por id', async () => {
      httpMock.delete.mockReturnValue(of({ data: undefined } as AxiosResponse));

      await controller.borrarFuente('8a7b');

      expect(httpMock.delete).toHaveBeenCalledWith(
        'http://render-service/fuentes/8a7b',
      );
    });

    // El 409 de "está en uso por la página X" es accionable: tiene que
    // llegarle al admin con su status y su mensaje, no como un 500 genérico.
    it('propaga el 409 de una fuente en uso con su mensaje', async () => {
      httpMock.delete.mockReturnValue(
        throwError(() => ({
          response: { status: 409, data: { message: 'La fuente está en uso por la página: Radar Illimani.' } },
        })),
      );

      await expect(controller.borrarFuente('8a7b')).rejects.toMatchObject({
        status: 409,
      });
    });
  });

  describe('fuentes', () => {
    const listado = [
      { ruta: 'assets/Radar Illimani/fuente.ttf', familia: 'Bebas Neue', tamano_bytes: 100 },
      { ruta: 'assets/_fuentes-google/Poppins-bold.otf', familia: 'Poppins', tamano_bytes: 200 },
    ];

    it('proxya el listado a render-service', async () => {
      httpMock.get.mockReturnValue(of({ data: listado } as AxiosResponse));

      await expect(controller.listarFuentes('p1')).resolves.toEqual(listado);
      expect(httpMock.get).toHaveBeenCalledWith(
        'http://render-service/paginas/p1/fuentes',
      );
    });

    it('streamea el .ttf desde el volumen compartido', async () => {
      httpMock.get.mockReturnValue(of({ data: listado } as AxiosResponse));
      const stream = fakeStream();
      (fs.createReadStream as jest.Mock).mockReturnValue(stream);
      const res = fakeResponse();

      await controller.archivoFuente('p1', 'assets/Radar Illimani/fuente.ttf', res);

      expect(fs.createReadStream).toHaveBeenCalledWith(
        '/shared/assets/Radar Illimani/fuente.ttf',
      );
      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'font/ttf');
    });

    it('distingue .otf de .ttf', async () => {
      httpMock.get.mockReturnValue(of({ data: listado } as AxiosResponse));
      (fs.createReadStream as jest.Mock).mockReturnValue(fakeStream());
      const res = fakeResponse();

      await controller.archivoFuente('p1', 'assets/_fuentes-google/Poppins-bold.otf', res);

      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'font/otf');
    });

    // La lista blanca son los DATOS, no la forma del string: un recorrido de
    // directorios no falla por normalización, falla porque no está en la lista
    // que devolvió render-service.
    it('rechaza una ruta que no está en el listado', async () => {
      httpMock.get.mockReturnValue(of({ data: listado } as AxiosResponse));

      await expect(
        controller.archivoFuente('p1', 'assets/Otro/fuente.ttf', fakeResponse()),
      ).rejects.toThrow(NotFoundException);
      expect(fs.createReadStream).not.toHaveBeenCalled();
    });

    it('rechaza un recorrido de directorios', async () => {
      httpMock.get.mockReturnValue(of({ data: listado } as AxiosResponse));

      await expect(
        controller.archivoFuente('p1', '../../etc/passwd', fakeResponse()),
      ).rejects.toThrow(NotFoundException);
      expect(fs.createReadStream).not.toHaveBeenCalled();
    });

    it('exige la ruta: sin ella es 400, no un listado entero', async () => {
      await expect(
        controller.archivoFuente('p1', undefined as unknown as string, fakeResponse()),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('preview-video', () => {
    const respuesta = (headers: Record<string, string>) =>
      of({ data: new ArrayBuffer(8), headers } as unknown as AxiosResponse);

    it('propaga el Content-Type que devuelve render-service', async () => {
      httpMock.post.mockReturnValue(respuesta({ 'content-type': 'video/mp4' }));
      const res = fakeResponse();

      await controller.previewVideo('p1', 'vertical', {}, res);

      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'video/mp4');
    });

    // Sin esto el aviso se pierde en silencio y el front muestra la animación
    // recortada como si fuera la diseñada.
    it('propaga el aviso de recorte', async () => {
      httpMock.post.mockReturnValue(
        respuesta({ 'content-type': 'video/mp4', 'x-animacion-recortada': 'salida-omitida' }),
      );
      const res = fakeResponse();

      await controller.previewVideo('p1', 'vertical', {}, res);

      expect(res.setHeader).toHaveBeenCalledWith('X-Animacion-Recortada', 'salida-omitida');
    });

    it('sin recorte no inventa el header', async () => {
      httpMock.post.mockReturnValue(respuesta({ 'content-type': 'video/mp4' }));
      const res = fakeResponse();

      await controller.previewVideo('p1', 'vertical', {}, res);

      expect(res.setHeader).not.toHaveBeenCalledWith(
        'X-Animacion-Recortada',
        expect.anything(),
      );
    });
  });
});
