import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { unlink } from 'node:fs/promises';
import { RenderJob } from './render-job.schema';
import { Trabajo } from './trabajo.schema';
import { RenderCleanupService } from './render-cleanup.service';

jest.mock('node:fs/promises', () => ({
  unlink: jest.fn(),
}));

describe('RenderCleanupService', () => {
  let service: RenderCleanupService;
  let loggerWarnSpy: jest.SpyInstance;

  interface RenderJobFiltroTest {
    estado: 'descartado' | 'guardado' | 'listo';
    updatedAt: { $lt: Date };
  }

  const renderJobFindExecMock = jest.fn();
  const renderJobDeleteOneExecMock = jest.fn();
  const renderJobCountDocumentsExecMock = jest.fn();
  const renderJobFindMock = jest.fn((filtro: RenderJobFiltroTest) => {
    void filtro;
    return { exec: renderJobFindExecMock };
  });
  const renderJobDeleteOneMock = jest.fn(() => ({
    exec: renderJobDeleteOneExecMock,
  }));
  const renderJobCountDocumentsMock = jest.fn(() => ({
    exec: renderJobCountDocumentsExecMock,
  }));
  const trabajoFindByIdExecMock = jest.fn();
  const trabajoDeleteOneExecMock = jest.fn();
  const trabajoFindByIdMock = jest.fn(() => ({
    exec: trabajoFindByIdExecMock,
  }));
  const trabajoDeleteOneMock = jest.fn(() => ({
    exec: trabajoDeleteOneExecMock,
  }));
  const configGetMock = jest.fn();

  beforeEach(async () => {
    renderJobFindExecMock.mockReset().mockResolvedValue([]);
    renderJobDeleteOneExecMock.mockReset().mockResolvedValue(undefined);
    renderJobCountDocumentsExecMock.mockReset().mockResolvedValue(1);
    renderJobFindMock.mockClear();
    renderJobDeleteOneMock.mockClear();
    renderJobCountDocumentsMock.mockClear();
    trabajoFindByIdExecMock.mockReset();
    trabajoDeleteOneExecMock.mockReset().mockResolvedValue(undefined);
    trabajoFindByIdMock.mockClear();
    trabajoDeleteOneMock.mockClear();
    configGetMock.mockReset().mockReturnValue('/render-service-root');
    (unlink as jest.Mock).mockReset().mockResolvedValue(undefined);
    loggerWarnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RenderCleanupService,
        {
          provide: getModelToken(RenderJob.name),
          useValue: {
            find: renderJobFindMock,
            deleteOne: renderJobDeleteOneMock,
            countDocuments: renderJobCountDocumentsMock,
          },
        },
        {
          provide: getModelToken(Trabajo.name),
          useValue: {
            findById: trabajoFindByIdMock,
            deleteOne: trabajoDeleteOneMock,
          },
        },
        { provide: ConfigService, useValue: { get: configGetMock } },
      ],
    }).compile();

    service = module.get<RenderCleanupService>(RenderCleanupService);
  });

  afterEach(() => {
    loggerWarnSpy.mockRestore();
  });

  it('queries descartado (24h), guardado (72h), and listo-sin-decision (72h) renders', async () => {
    await service.limpiarRendersVencidos();

    expect(renderJobFindMock).toHaveBeenCalledTimes(3);
    const [primerFiltro] = renderJobFindMock.mock.calls[0];
    expect(primerFiltro.estado).toBe('descartado');
    const veinticuatroHorasAtras = Date.now() - 24 * 60 * 60 * 1000;
    expect(primerFiltro.updatedAt.$lt.getTime()).toBeCloseTo(
      veinticuatroHorasAtras,
      -3,
    );

    const [segundoFiltro] = renderJobFindMock.mock.calls[1];
    expect(segundoFiltro.estado).toBe('guardado');
    const setentaYDosHorasAtras = Date.now() - 72 * 60 * 60 * 1000;
    expect(segundoFiltro.updatedAt.$lt.getTime()).toBeCloseTo(
      setentaYDosHorasAtras,
      -3,
    );

    const [tercerFiltro] = renderJobFindMock.mock.calls[2];
    expect(tercerFiltro.estado).toBe('listo');
    expect(tercerFiltro.updatedAt.$lt.getTime()).toBeCloseTo(
      setentaYDosHorasAtras,
      -3,
    );
  });

  it('deletes the file and the record for a vencido descartado render', async () => {
    const renderId = new Types.ObjectId();
    const trabajoId = new Types.ObjectId();
    renderJobFindExecMock
      .mockResolvedValueOnce([
        { _id: renderId, trabajo_id: trabajoId, output_path: 'rendered/1-pagina.mp4' },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const resultado = await service.limpiarRendersVencidos();

    expect(unlink).toHaveBeenCalledWith(
      '/render-service-root/rendered/1-pagina.mp4',
    );
    expect(renderJobDeleteOneMock).toHaveBeenCalledWith({ _id: renderId });
    expect(resultado).toEqual({
      descartados: 1,
      guardados: 0,
      sinDecidir: 0,
      trabajosHuerfanos: 0,
    });
  });

  it('deletes the file and the record for a vencido guardado render', async () => {
    const renderId = new Types.ObjectId();
    const trabajoId = new Types.ObjectId();
    renderJobFindExecMock
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { _id: renderId, trabajo_id: trabajoId, output_path: 'rendered/2-pagina.mp4' },
      ])
      .mockResolvedValueOnce([]);

    const resultado = await service.limpiarRendersVencidos();

    expect(unlink).toHaveBeenCalledWith(
      '/render-service-root/rendered/2-pagina.mp4',
    );
    expect(renderJobDeleteOneMock).toHaveBeenCalledWith({ _id: renderId });
    expect(resultado).toEqual({
      descartados: 0,
      guardados: 1,
      sinDecidir: 0,
      trabajosHuerfanos: 0,
    });
  });

  it('deletes the file and the record for a listo render nobody decided on within 72h', async () => {
    const renderId = new Types.ObjectId();
    const trabajoId = new Types.ObjectId();
    renderJobFindExecMock
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { _id: renderId, trabajo_id: trabajoId, output_path: 'rendered/3-pagina.mp4' },
      ]);

    const resultado = await service.limpiarRendersVencidos();

    expect(unlink).toHaveBeenCalledWith(
      '/render-service-root/rendered/3-pagina.mp4',
    );
    expect(renderJobDeleteOneMock).toHaveBeenCalledWith({ _id: renderId });
    expect(resultado).toEqual({
      descartados: 0,
      guardados: 0,
      sinDecidir: 1,
      trabajosHuerfanos: 0,
    });
  });

  it('treats ENOENT as success and still deletes the record, without logging a warning', async () => {
    const renderId = new Types.ObjectId();
    const trabajoId = new Types.ObjectId();
    renderJobFindExecMock
      .mockResolvedValueOnce([
        { _id: renderId, trabajo_id: trabajoId, output_path: 'rendered/3-pagina.mp4' },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const enoent = Object.assign(new Error('no such file'), {
      code: 'ENOENT',
    });
    (unlink as jest.Mock).mockRejectedValue(enoent);

    await service.limpiarRendersVencidos();

    expect(renderJobDeleteOneMock).toHaveBeenCalledWith({ _id: renderId });
    expect(loggerWarnSpy).not.toHaveBeenCalled();
  });

  it('logs a warning but still deletes the record when unlink fails for a reason other than ENOENT', async () => {
    const renderId = new Types.ObjectId();
    const trabajoId = new Types.ObjectId();
    renderJobFindExecMock
      .mockResolvedValueOnce([
        { _id: renderId, trabajo_id: trabajoId, output_path: 'rendered/4-pagina.mp4' },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const permisoDenegado = Object.assign(new Error('permission denied'), {
      code: 'EACCES',
    });
    (unlink as jest.Mock).mockRejectedValue(permisoDenegado);

    await service.limpiarRendersVencidos();

    expect(renderJobDeleteOneMock).toHaveBeenCalledWith({ _id: renderId });
    expect(loggerWarnSpy).toHaveBeenCalledWith(
      expect.stringContaining('permission denied'),
    );
  });

  it('skips the file deletion attempt when the render has no output_path', async () => {
    const renderId = new Types.ObjectId();
    const trabajoId = new Types.ObjectId();
    renderJobFindExecMock
      .mockResolvedValueOnce([
        { _id: renderId, trabajo_id: trabajoId, output_path: undefined },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    await service.limpiarRendersVencidos();

    expect(unlink).not.toHaveBeenCalled();
    expect(renderJobDeleteOneMock).toHaveBeenCalledWith({ _id: renderId });
  });

  describe('trabajos huérfanos', () => {
    it('does not check any trabajo when nothing was deleted this run', async () => {
      await service.limpiarRendersVencidos();

      expect(renderJobCountDocumentsMock).not.toHaveBeenCalled();
      expect(trabajoFindByIdMock).not.toHaveBeenCalled();
      expect(trabajoDeleteOneMock).not.toHaveBeenCalled();
    });

    it('deletes the trabajo and its input file once its last render is cleaned up', async () => {
      const renderId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      renderJobFindExecMock
        .mockResolvedValueOnce([
          { _id: renderId, trabajo_id: trabajoId, output_path: 'rendered/1-pagina.mp4' },
        ])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      renderJobCountDocumentsExecMock.mockResolvedValue(0);
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        input_path: '/uploads/original.mp4',
      });

      const resultado = await service.limpiarRendersVencidos();

      expect(renderJobCountDocumentsMock).toHaveBeenCalledWith({
        trabajo_id: trabajoId,
      });
      expect(unlink).toHaveBeenCalledWith('/uploads/original.mp4');
      expect(trabajoDeleteOneMock).toHaveBeenCalledWith({ _id: trabajoId });
      expect(resultado.trabajosHuerfanos).toBe(1);
    });

    it('does not delete a trabajo that still has other renders remaining', async () => {
      const renderId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      renderJobFindExecMock
        .mockResolvedValueOnce([
          { _id: renderId, trabajo_id: trabajoId, output_path: 'rendered/1-pagina.mp4' },
        ])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      renderJobCountDocumentsExecMock.mockResolvedValue(1);

      const resultado = await service.limpiarRendersVencidos();

      expect(trabajoFindByIdMock).not.toHaveBeenCalled();
      expect(trabajoDeleteOneMock).not.toHaveBeenCalled();
      expect(resultado.trabajosHuerfanos).toBe(0);
    });

    it('checks the same trabajo only once even if two of its renders were cleaned in the same run', async () => {
      const trabajoId = new Types.ObjectId();
      renderJobFindExecMock
        .mockResolvedValueOnce([
          {
            _id: new Types.ObjectId(),
            trabajo_id: trabajoId,
            output_path: 'rendered/1-pagina.mp4',
          },
        ])
        .mockResolvedValueOnce([
          {
            _id: new Types.ObjectId(),
            trabajo_id: trabajoId,
            output_path: 'rendered/2-pagina.mp4',
          },
        ])
        .mockResolvedValueOnce([]);
      renderJobCountDocumentsExecMock.mockResolvedValue(0);
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        input_path: '/uploads/original.mp4',
      });

      const resultado = await service.limpiarRendersVencidos();

      expect(renderJobCountDocumentsMock).toHaveBeenCalledTimes(1);
      expect(trabajoDeleteOneMock).toHaveBeenCalledTimes(1);
      expect(resultado.trabajosHuerfanos).toBe(1);
    });

    it('skips deleting the trabajo file when input_path is missing, but still deletes the record', async () => {
      const renderId = new Types.ObjectId();
      const trabajoId = new Types.ObjectId();
      renderJobFindExecMock
        .mockResolvedValueOnce([
          { _id: renderId, trabajo_id: trabajoId, output_path: 'rendered/1-pagina.mp4' },
        ])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      renderJobCountDocumentsExecMock.mockResolvedValue(0);
      trabajoFindByIdExecMock.mockResolvedValue({
        _id: trabajoId,
        input_path: undefined,
      });

      await service.limpiarRendersVencidos();

      expect(unlink).not.toHaveBeenCalledWith(undefined);
      expect(trabajoDeleteOneMock).toHaveBeenCalledWith({ _id: trabajoId });
    });
  });
});
