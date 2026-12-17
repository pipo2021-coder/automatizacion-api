import { Test, TestingModule } from '@nestjs/testing';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PublicacionesController } from './publicaciones.controller';
import { PublicacionesService } from './publicaciones.service';
import { ProgramacionMetaService } from './programacion-meta.service';

describe('PublicacionesController', () => {
  let controller: PublicacionesController;
  const prepararDestinosMock = jest.fn();
  const publicarMock = jest.fn();
  const listarDestinosMock = jest.fn();
  const aplicarCaptionMasivoMock = jest.fn();
  const editarDestinoMock = jest.fn();
  const publicarDestinoMock = jest.fn();
  const publicarRenderMock = jest.fn();
  const reintentarDestinoMock = jest.fn();
  const eliminarPublicacionMock = jest.fn();

  beforeEach(async () => {
    prepararDestinosMock.mockReset();
    publicarMock.mockReset();
    listarDestinosMock.mockReset();
    aplicarCaptionMasivoMock.mockReset();
    editarDestinoMock.mockReset();
    publicarDestinoMock.mockReset();
    publicarRenderMock.mockReset();
    reintentarDestinoMock.mockReset();
    eliminarPublicacionMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [PublicacionesController],
      providers: [
        {
          provide: PublicacionesService,
          useValue: {
            prepararDestinos: prepararDestinosMock,
            publicar: publicarMock,
            listarDestinos: listarDestinosMock,
            aplicarCaptionMasivo: aplicarCaptionMasivoMock,
            editarDestino: editarDestinoMock,
            publicarDestino: publicarDestinoMock,
            publicarRender: publicarRenderMock,
            reintentarDestino: reintentarDestinoMock,
            eliminarPublicacion: eliminarPublicacionMock,
          },
        },
        { provide: ProgramacionMetaService, useValue: {} },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<PublicacionesController>(PublicacionesController);
  });

  it('delegates POST /trabajos/:id/destinos/preparar to PublicacionesService.prepararDestinos', async () => {
    const usuario = { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' as const };
    prepararDestinosMock.mockResolvedValue([{ id: 'destino-1' }]);

    const resultado = await controller.prepararDestinos('trabajo-1', { user: usuario });

    expect(resultado).toEqual([{ id: 'destino-1' }]);
    expect(prepararDestinosMock).toHaveBeenCalledWith('trabajo-1', usuario);
  });

  it('delegates POST /trabajos/:id/publicar to PublicacionesService.publicar', async () => {
    const usuario = { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' as const };
    publicarMock.mockResolvedValue([{ id: 'destino-1' }]);

    const resultado = await controller.publicar('trabajo-1', { user: usuario });

    expect(resultado).toEqual([{ id: 'destino-1' }]);
    expect(publicarMock).toHaveBeenCalledWith('trabajo-1', usuario);
  });

  it('delegates GET /trabajos/:id/destinos to PublicacionesService.listarDestinos', async () => {
    const usuario = { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' as const };
    listarDestinosMock.mockResolvedValue([{ id: 'destino-1' }]);

    const resultado = await controller.listarDestinos('trabajo-1', { user: usuario });

    expect(resultado).toEqual([{ id: 'destino-1' }]);
    expect(listarDestinosMock).toHaveBeenCalledWith('trabajo-1', usuario);
  });

  it('delegates PATCH /trabajos/:id/destinos/caption-masivo to PublicacionesService.aplicarCaptionMasivo', async () => {
    const usuario = { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' as const };
    aplicarCaptionMasivoMock.mockResolvedValue([{ id: 'destino-1' }]);

    const resultado = await controller.aplicarCaptionMasivo(
      'trabajo-1',
      { caption: 'texto', hashtags: ['#tag'] },
      { user: usuario },
    );

    expect(resultado).toEqual([{ id: 'destino-1' }]);
    expect(aplicarCaptionMasivoMock).toHaveBeenCalledWith('trabajo-1', usuario, {
      caption: 'texto',
      hashtags: ['#tag'],
    });
  });

  it('delegates PATCH /trabajos/:id/destinos/:destinoId to PublicacionesService.editarDestino', async () => {
    const usuario = { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' as const };
    editarDestinoMock.mockResolvedValue({ id: 'destino-1' });

    const resultado = await controller.editarDestino(
      'trabajo-1',
      'destino-1',
      { incluido: false },
      { user: usuario },
    );

    expect(resultado).toEqual({ id: 'destino-1' });
    expect(editarDestinoMock).toHaveBeenCalledWith('trabajo-1', 'destino-1', usuario, {
      incluido: false,
    });
  });

  it('delegates POST /trabajos/:id/destinos/:destinoId/publicar to PublicacionesService.publicarDestino', async () => {
    const usuario = { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' as const };
    publicarDestinoMock.mockResolvedValue({ id: 'destino-1' });

    const resultado = await controller.publicarDestino('trabajo-1', 'destino-1', { user: usuario });

    expect(resultado).toEqual({ id: 'destino-1' });
    expect(publicarDestinoMock).toHaveBeenCalledWith('trabajo-1', 'destino-1', usuario);
  });

  it('delegates POST /trabajos/:id/renders/:renderId/publicar to PublicacionesService.publicarRender', async () => {
    const usuario = { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' as const };
    publicarRenderMock.mockResolvedValue([{ id: 'destino-1' }]);

    const resultado = await controller.publicarRender('trabajo-1', 'render-1', { user: usuario });

    expect(resultado).toEqual([{ id: 'destino-1' }]);
    expect(publicarRenderMock).toHaveBeenCalledWith('trabajo-1', 'render-1', usuario);
  });

  it('delegates POST /trabajos/:id/destinos/:destinoId/reintentar to PublicacionesService.reintentarDestino', async () => {
    const usuario = { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' as const };
    reintentarDestinoMock.mockResolvedValue({ id: 'destino-1' });

    const resultado = await controller.reintentarDestino('trabajo-1', 'destino-1', { user: usuario });

    expect(resultado).toEqual({ id: 'destino-1' });
    expect(reintentarDestinoMock).toHaveBeenCalledWith('trabajo-1', 'destino-1', usuario);
  });

  it('delegates DELETE /trabajos/:id/destinos/:destinoId/publicacion to PublicacionesService.eliminarPublicacion', async () => {
    const usuario = { sub: 'usuario-1', email: 'a@b.com', rol: 'regular' as const };
    eliminarPublicacionMock.mockResolvedValue({ id: 'destino-1' });

    const resultado = await controller.eliminarPublicacion('trabajo-1', 'destino-1', {
      user: usuario,
    });

    expect(resultado).toEqual({ id: 'destino-1' });
    expect(eliminarPublicacionMock).toHaveBeenCalledWith('trabajo-1', 'destino-1', usuario);
  });
});
