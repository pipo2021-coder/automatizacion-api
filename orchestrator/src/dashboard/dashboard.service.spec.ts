import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { Pagina } from '../paginas/pagina.schema';
import { Destino } from '../publicaciones/destino.schema';
import { RenderJob } from '../trabajos/render-job.schema';
import { Trabajo } from '../trabajos/trabajo.schema';
import { DashboardService } from './dashboard.service';
import { JwtPayload } from '../auth/jwt.strategy';

describe('DashboardService', () => {
  let service: DashboardService;

  const paginaFindExecMock = jest.fn();
  const paginaSelectMock = jest.fn(() => ({ exec: paginaFindExecMock }));
  const paginaFindMock = jest.fn(() => ({ select: paginaSelectMock }));

  interface TrabajoFiltroTest {
    usuario_id?: Types.ObjectId;
    createdAt: { $gte: Date };
  }

  const trabajoFindExecMock = jest.fn();
  const trabajoSelectMock = jest.fn(() => ({ exec: trabajoFindExecMock }));
  const trabajoFindMock = jest.fn((filtro: TrabajoFiltroTest) => {
    void filtro;
    return { select: trabajoSelectMock };
  });
  const trabajoCountDocumentsExecMock = jest.fn();
  const trabajoCountDocumentsMock = jest.fn(() => ({
    exec: trabajoCountDocumentsExecMock,
  }));

  interface RenderJobCountFiltroTest {
    trabajo_id?: { $in: Types.ObjectId[] };
    estado: string;
  }

  const renderJobAggregateMock = jest.fn();
  const renderJobCountDocumentsExecMock = jest.fn();
  const renderJobCountDocumentsMock = jest.fn(
    (filtro: RenderJobCountFiltroTest) => {
      void filtro;
      return { exec: renderJobCountDocumentsExecMock };
    },
  );
  const renderJobFindExecMock = jest.fn();
  const renderJobSelectMock = jest.fn(() => ({ exec: renderJobFindExecMock }));
  const renderJobFindMock = jest.fn(() => ({ select: renderJobSelectMock }));
  const destinoAggregateMock = jest.fn();

  beforeEach(async () => {
    paginaFindExecMock.mockReset();
    paginaSelectMock.mockClear();
    paginaFindMock.mockClear();
    trabajoFindExecMock.mockReset();
    trabajoSelectMock.mockClear();
    trabajoFindMock.mockClear();
    trabajoCountDocumentsExecMock.mockReset();
    trabajoCountDocumentsMock.mockClear();
    renderJobAggregateMock.mockReset();
    renderJobCountDocumentsExecMock.mockReset();
    renderJobCountDocumentsMock.mockClear();
    renderJobFindExecMock.mockReset();
    renderJobSelectMock.mockClear();
    renderJobFindMock.mockClear();
    destinoAggregateMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DashboardService,
        {
          provide: getModelToken(Pagina.name),
          useValue: { find: paginaFindMock },
        },
        {
          provide: getModelToken(Trabajo.name),
          useValue: {
            find: trabajoFindMock,
            countDocuments: trabajoCountDocumentsMock,
          },
        },
        {
          provide: getModelToken(RenderJob.name),
          useValue: {
            aggregate: renderJobAggregateMock,
            countDocuments: renderJobCountDocumentsMock,
            find: renderJobFindMock,
          },
        },
        {
          provide: getModelToken(Destino.name),
          useValue: { aggregate: destinoAggregateMock },
        },
      ],
    }).compile();

    service = module.get<DashboardService>(DashboardService);
  });

  describe('getSaludPaginas', () => {
    it('counts páginas by how many of the 3 formats they have, and lists the incomplete ones', async () => {
      paginaFindExecMock.mockResolvedValue([
        { id: 'p1', nombre: 'Radar Illimani', overlay_formats: [1, 2, 3] },
        { id: 'p2', nombre: 'Alteño Alerta', overlay_formats: [1] },
        { id: 'p3', nombre: 'Sin Configurar', overlay_formats: [] },
      ]);

      const resultado = await service.getSaludPaginas();

      expect(resultado.total_paginas).toBe(3);
      expect(resultado.por_formatos_completos).toEqual({
        '0': 1,
        '1': 1,
        '2': 0,
        '3': 1,
      });
      expect(resultado.paginas_incompletas).toEqual([
        { id: 'p2', nombre: 'Alteño Alerta', formatos_completos: 1 },
        { id: 'p3', nombre: 'Sin Configurar', formatos_completos: 0 },
      ]);
    });

    it('returns an empty result when there are no páginas', async () => {
      paginaFindExecMock.mockResolvedValue([]);

      const resultado = await service.getSaludPaginas();

      expect(resultado.total_paginas).toBe(0);
      expect(resultado.por_formatos_completos).toEqual({
        '0': 0,
        '1': 0,
        '2': 0,
        '3': 0,
      });
      expect(resultado.paginas_incompletas).toEqual([]);
    });
  });

  describe('getActividad', () => {
    it('counts trabajos in the last 7 days, filtered by usuario when given', async () => {
      trabajoFindExecMock.mockResolvedValueOnce([
        {
          _id: new Types.ObjectId(),
          createdAt: new Date(),
          usuario_id: new Types.ObjectId(),
        },
      ]);
      trabajoCountDocumentsExecMock.mockResolvedValue(0);
      renderJobAggregateMock.mockResolvedValue([]);

      const usuarioId = new Types.ObjectId();
      const resultado = await service.getActividad(usuarioId);

      expect(resultado.trabajos_7d).toBe(1);
      const [filtro] = trabajoFindMock.mock.calls[0];
      expect(filtro.usuario_id).toEqual(usuarioId);
      expect(filtro.createdAt.$gte).toBeInstanceOf(Date);
    });

    it('counts trabajos across all users when no usuario is given', async () => {
      trabajoFindExecMock.mockResolvedValueOnce([]);
      trabajoCountDocumentsExecMock.mockResolvedValue(0);
      renderJobAggregateMock.mockResolvedValue([]);

      await service.getActividad(undefined);

      const [filtro] = trabajoFindMock.mock.calls[0];
      expect(filtro.usuario_id).toBeUndefined();
    });

    it('counts trabajos_en_curso from estado_general regardless of the 7-day window', async () => {
      trabajoFindExecMock.mockResolvedValueOnce([]);
      trabajoCountDocumentsExecMock.mockResolvedValue(2);
      renderJobAggregateMock.mockResolvedValue([]);

      const resultado = await service.getActividad(new Types.ObjectId());

      expect(resultado.trabajos_en_curso).toBe(2);
      expect(trabajoCountDocumentsMock).toHaveBeenCalledWith(
        expect.objectContaining({ estado_general: 'procesando' }),
      );
    });

    it('fills renders_por_estado with 0 for every estado not returned by the aggregation', async () => {
      trabajoFindExecMock.mockResolvedValueOnce([
        {
          _id: new Types.ObjectId(),
          createdAt: new Date(),
          usuario_id: new Types.ObjectId(),
        },
      ]);
      trabajoCountDocumentsExecMock.mockResolvedValue(0);
      renderJobAggregateMock.mockResolvedValue([
        { _id: 'listo', count: 3 },
        { _id: 'error', count: 1 },
      ]);

      const resultado = await service.getActividad(new Types.ObjectId());

      expect(resultado.renders_por_estado).toEqual({
        pendiente: 0,
        renderizando: 0,
        listo: 3,
        error: 1,
        aceptado: 0,
        descartado: 0,
        guardado: 0,
      });
    });

    it('skips the renders aggregation entirely when there are no trabajos in the window', async () => {
      trabajoFindExecMock.mockResolvedValueOnce([]);
      trabajoCountDocumentsExecMock.mockResolvedValue(0);

      const resultado = await service.getActividad(new Types.ObjectId());

      expect(renderJobAggregateMock).not.toHaveBeenCalled();
      expect(resultado.renders_por_estado).toEqual({
        pendiente: 0,
        renderizando: 0,
        listo: 0,
        error: 0,
        aceptado: 0,
        descartado: 0,
        guardado: 0,
      });
    });

    it('computes tasa_exito_7d as éxito / (éxito + error)', async () => {
      trabajoFindExecMock.mockResolvedValueOnce([
        {
          _id: new Types.ObjectId(),
          createdAt: new Date(),
          usuario_id: new Types.ObjectId(),
        },
      ]);
      trabajoCountDocumentsExecMock.mockResolvedValue(0);
      renderJobAggregateMock.mockResolvedValue([
        { _id: 'listo', count: 6 },
        { _id: 'aceptado', count: 2 },
        { _id: 'guardado', count: 1 },
        { _id: 'error', count: 1 },
      ]);

      const resultado = await service.getActividad(new Types.ObjectId());

      expect(resultado.tasa_exito_7d).toBe(90);
    });

    it('returns tasa_exito_7d null when no renders finished (avoids a misleading 0%)', async () => {
      trabajoFindExecMock.mockResolvedValueOnce([
        {
          _id: new Types.ObjectId(),
          createdAt: new Date(),
          usuario_id: new Types.ObjectId(),
        },
      ]);
      trabajoCountDocumentsExecMock.mockResolvedValue(0);
      renderJobAggregateMock.mockResolvedValue([
        { _id: 'pendiente', count: 2 },
      ]);

      const resultado = await service.getActividad(new Types.ObjectId());

      expect(resultado.tasa_exito_7d).toBeNull();
    });

    it('builds a 7-entry serie_diaria in UTC, filling days with no trabajos as 0', async () => {
      const hoyUtc = new Date(Date.UTC(2026, 5, 15, 10, 0, 0));
      jest.useFakeTimers().setSystemTime(hoyUtc);

      trabajoFindExecMock.mockResolvedValueOnce([
        {
          _id: new Types.ObjectId(),
          createdAt: new Date(Date.UTC(2026, 5, 15, 3, 0, 0)),
          usuario_id: new Types.ObjectId(),
        },
        {
          _id: new Types.ObjectId(),
          createdAt: new Date(Date.UTC(2026, 5, 15, 20, 0, 0)),
          usuario_id: new Types.ObjectId(),
        },
        {
          _id: new Types.ObjectId(),
          createdAt: new Date(Date.UTC(2026, 5, 10, 12, 0, 0)),
          usuario_id: new Types.ObjectId(),
        },
      ]);
      trabajoCountDocumentsExecMock.mockResolvedValue(0);
      renderJobAggregateMock.mockResolvedValue([]);

      const resultado = await service.getActividad(new Types.ObjectId());

      expect(resultado.serie_diaria).toEqual([
        { fecha: '2026-06-09', trabajos: 0 },
        { fecha: '2026-06-10', trabajos: 1 },
        { fecha: '2026-06-11', trabajos: 0 },
        { fecha: '2026-06-12', trabajos: 0 },
        { fecha: '2026-06-13', trabajos: 0 },
        { fecha: '2026-06-14', trabajos: 0 },
        { fecha: '2026-06-15', trabajos: 2 },
      ]);

      jest.useRealTimers();
    });

    it('adds usuarios_activos_7d only for the global (no usuario filter) call', async () => {
      const usuarioA = new Types.ObjectId();
      const usuarioB = new Types.ObjectId();
      trabajoFindExecMock.mockResolvedValueOnce([
        {
          _id: new Types.ObjectId(),
          createdAt: new Date(),
          usuario_id: usuarioA,
        },
        {
          _id: new Types.ObjectId(),
          createdAt: new Date(),
          usuario_id: usuarioB,
        },
        {
          _id: new Types.ObjectId(),
          createdAt: new Date(),
          usuario_id: usuarioA,
        },
      ]);
      trabajoCountDocumentsExecMock.mockResolvedValue(0);
      renderJobAggregateMock.mockResolvedValue([]);

      const global = await service.getActividad(undefined);
      expect(global.usuarios_activos_7d).toBe(2);

      trabajoFindExecMock.mockResolvedValueOnce([]);
      const personal = await service.getActividad(new Types.ObjectId());
      expect(personal.usuarios_activos_7d).toBeUndefined();
    });
  });

  describe('getRendimiento', () => {
    // getRendimiento calls trabajoModel.find() up to twice when usuarioId is
    // given: once for the 7-day ventana (tiempos promedio), once unwindowed
    // for "all of this usuario's trabajos" (renders_en_cola/activos_ahora).
    // Tests that pass a usuarioId must queue a resolved value for both.

    it('averages tiempo_cola_ms and tiempo_render_ms from the aggregation result', async () => {
      trabajoFindExecMock
        .mockResolvedValueOnce([{ _id: new Types.ObjectId() }]) // ventana
        .mockResolvedValueOnce([]); // trabajosTodos (para "ahora")
      renderJobAggregateMock.mockResolvedValueOnce([
        { tiempoColaPromedio: 1234.6, tiempoRenderPromedio: 5678.2 },
      ]);
      renderJobCountDocumentsExecMock.mockResolvedValue(0);

      const resultado = await service.getRendimiento(new Types.ObjectId());

      expect(resultado.tiempo_cola_promedio_ms).toBe(1235);
      expect(resultado.tiempo_render_promedio_ms).toBe(5678);
    });

    it('returns null averages when there are no finished renders with render_started_at in the window', async () => {
      trabajoFindExecMock
        .mockResolvedValueOnce([{ _id: new Types.ObjectId() }]) // ventana
        .mockResolvedValueOnce([]); // trabajosTodos
      renderJobAggregateMock.mockResolvedValueOnce([]);
      renderJobCountDocumentsExecMock.mockResolvedValue(0);

      const resultado = await service.getRendimiento(new Types.ObjectId());

      expect(resultado.tiempo_cola_promedio_ms).toBeNull();
      expect(resultado.tiempo_render_promedio_ms).toBeNull();
    });

    it('skips the aggregation entirely when there are no trabajos in the window', async () => {
      trabajoFindExecMock
        .mockResolvedValueOnce([]) // ventana, sin trabajos
        .mockResolvedValueOnce([]); // trabajosTodos
      renderJobCountDocumentsExecMock.mockResolvedValue(0);

      const resultado = await service.getRendimiento(new Types.ObjectId());

      expect(renderJobAggregateMock).not.toHaveBeenCalled();
      expect(resultado.tiempo_cola_promedio_ms).toBeNull();
    });

    it('scopes renders_en_cola_ahora/renders_activos_ahora to the usuario, unwindowed, when a usuario is given', async () => {
      const usuarioId = new Types.ObjectId();
      const trabajoIdA = new Types.ObjectId();
      const trabajoIdB = new Types.ObjectId();
      trabajoFindExecMock
        .mockResolvedValueOnce([]) // ventana query (for tiempos promedio)
        .mockResolvedValueOnce([{ _id: trabajoIdA }, { _id: trabajoIdB }]); // all-time query (for "ahora" counts)
      renderJobCountDocumentsExecMock
        .mockResolvedValueOnce(2) // pendiente
        .mockResolvedValueOnce(1); // renderizando

      const resultado = await service.getRendimiento(usuarioId);

      expect(resultado.renders_en_cola_ahora).toBe(2);
      expect(resultado.renders_activos_ahora).toBe(1);
      const llamadaPendiente = renderJobCountDocumentsMock.mock.calls[0][0];
      expect(llamadaPendiente.trabajo_id!.$in).toEqual([
        trabajoIdA,
        trabajoIdB,
      ]);
      expect(llamadaPendiente.estado).toBe('pendiente');
    });

    it('does not filter by trabajo_id for the global (no usuario) "ahora" counts', async () => {
      trabajoFindExecMock.mockResolvedValueOnce([]);
      renderJobCountDocumentsExecMock
        .mockResolvedValueOnce(5)
        .mockResolvedValueOnce(3);

      const resultado = await service.getRendimiento(undefined);

      expect(resultado.renders_en_cola_ahora).toBe(5);
      expect(resultado.renders_activos_ahora).toBe(3);
      const llamadaPendiente = renderJobCountDocumentsMock.mock.calls[0][0];
      expect(llamadaPendiente.trabajo_id).toBeUndefined();
    });
  });

  describe('getPublicaciones', () => {
    it('skips the destinos aggregation entirely when there are no trabajos in the window', async () => {
      trabajoFindExecMock.mockResolvedValueOnce([]);

      const resultado = await service.getPublicaciones(new Types.ObjectId());

      expect(renderJobFindMock).not.toHaveBeenCalled();
      expect(destinoAggregateMock).not.toHaveBeenCalled();
      expect(resultado.publicaciones_7d).toBe(0);
      expect(resultado.publicaciones_por_estado).toEqual({
        borrador: 0,
        programado: 0,
        pendiente: 0,
        publicando: 0,
        publicado: 0,
        error: 0,
      });
      expect(resultado.tasa_exito_7d).toBeNull();
    });

    it('fills publicaciones_por_estado with 0 for every estado not returned by the aggregation', async () => {
      trabajoFindExecMock.mockResolvedValueOnce([
        { _id: new Types.ObjectId() },
      ]);
      renderJobFindExecMock.mockResolvedValueOnce([
        { _id: new Types.ObjectId() },
      ]);
      destinoAggregateMock.mockResolvedValue([
        { _id: 'publicado', count: 6 },
        { _id: 'error', count: 1 },
      ]);

      const resultado = await service.getPublicaciones(new Types.ObjectId());

      expect(resultado.publicaciones_por_estado).toEqual({
        borrador: 0,
        programado: 0,
        pendiente: 0,
        publicando: 0,
        publicado: 6,
        error: 1,
      });
      expect(resultado.publicaciones_7d).toBe(7);
    });

    it('cuenta los destinos programados en su propia clave y en el total', async () => {
      trabajoFindExecMock.mockResolvedValueOnce([
        { _id: new Types.ObjectId() },
      ]);
      renderJobFindExecMock.mockResolvedValueOnce([
        { _id: new Types.ObjectId() },
      ]);
      destinoAggregateMock.mockResolvedValue([
        { _id: 'programado', count: 4 },
        { _id: 'publicado', count: 2 },
      ]);

      const resultado = await service.getPublicaciones(new Types.ObjectId());

      expect(resultado.publicaciones_por_estado.programado).toBe(4);
      expect(resultado.publicaciones_7d).toBe(6);
    });

    it('computes tasa_exito_7d as publicado / (publicado + error)', async () => {
      trabajoFindExecMock.mockResolvedValueOnce([
        { _id: new Types.ObjectId() },
      ]);
      renderJobFindExecMock.mockResolvedValueOnce([
        { _id: new Types.ObjectId() },
      ]);
      destinoAggregateMock.mockResolvedValue([
        { _id: 'publicado', count: 6 },
        { _id: 'error', count: 1 },
      ]);

      const resultado = await service.getPublicaciones(new Types.ObjectId());

      expect(resultado.tasa_exito_7d).toBeCloseTo(85.7, 1);
    });

    it('returns tasa_exito_7d null when no publicaciones finished (avoids a misleading 0%)', async () => {
      trabajoFindExecMock.mockResolvedValueOnce([
        { _id: new Types.ObjectId() },
      ]);
      renderJobFindExecMock.mockResolvedValueOnce([
        { _id: new Types.ObjectId() },
      ]);
      destinoAggregateMock.mockResolvedValue([{ _id: 'borrador', count: 3 }]);

      const resultado = await service.getPublicaciones(new Types.ObjectId());

      expect(resultado.tasa_exito_7d).toBeNull();
    });
  });

  describe('getDashboard', () => {
    function usuario(rol: 'admin' | 'regular'): JwtPayload {
      return { sub: new Types.ObjectId().toString(), email: 'a@b.com', rol };
    }

    beforeEach(() => {
      trabajoFindExecMock.mockResolvedValue([]);
      trabajoCountDocumentsExecMock.mockResolvedValue(0);
      renderJobAggregateMock.mockResolvedValue([]);
      renderJobCountDocumentsExecMock.mockResolvedValue(0);
      renderJobFindExecMock.mockResolvedValue([]);
      destinoAggregateMock.mockResolvedValue([]);
      paginaFindExecMock.mockResolvedValue([]);
    });

    it('returns only personal for a regular usuario', async () => {
      const resultado = await service.getDashboard(usuario('regular'));

      expect(resultado.personal).toBeDefined();
      expect(resultado.global).toBeUndefined();
    });

    it('returns personal + global (with paginas) for an admin', async () => {
      const resultado = await service.getDashboard(usuario('admin'));

      expect(resultado.personal).toBeDefined();
      expect(resultado.global).toBeDefined();
      expect(resultado.global!.paginas).toBeDefined();
      expect(resultado.global!.actividad).toBeDefined();
      expect(resultado.global!.rendimiento).toBeDefined();
      expect(resultado.global!.publicaciones).toBeDefined();
    });

    it('scopes the personal calls to the requesting usuario and the global calls to undefined, for an admin', async () => {
      const actividadSpy = jest.spyOn(service, 'getActividad');
      const rendimientoSpy = jest.spyOn(service, 'getRendimiento');
      const admin = usuario('admin');

      await service.getDashboard(admin);

      const usuarioId = new Types.ObjectId(admin.sub);
      expect(actividadSpy).toHaveBeenCalledTimes(2);
      expect(rendimientoSpy).toHaveBeenCalledTimes(2);
      // El primer par (Promise.all "personal") va scopeado al usuario; el
      // segundo par (Promise.all "global") va sin scope. Se pinnea también
      // por contenido (no solo orden) para que un swap no pase inadvertido.
      expect(actividadSpy).toHaveBeenNthCalledWith(1, usuarioId);
      expect(rendimientoSpy).toHaveBeenNthCalledWith(1, usuarioId);
      expect(actividadSpy).toHaveBeenNthCalledWith(2, undefined);
      expect(rendimientoSpy).toHaveBeenNthCalledWith(2, undefined);
      expect(actividadSpy.mock.calls).toEqual([[usuarioId], [undefined]]);
      expect(rendimientoSpy.mock.calls).toEqual([[usuarioId], [undefined]]);
    });

    it('scopes getActividad/getRendimiento to the usuario exactly once and never calls getSaludPaginas, for a regular usuario', async () => {
      const actividadSpy = jest.spyOn(service, 'getActividad');
      const rendimientoSpy = jest.spyOn(service, 'getRendimiento');
      const saludPaginasSpy = jest.spyOn(service, 'getSaludPaginas');
      const regular = usuario('regular');

      await service.getDashboard(regular);

      const usuarioId = new Types.ObjectId(regular.sub);
      expect(actividadSpy).toHaveBeenCalledTimes(1);
      expect(actividadSpy).toHaveBeenCalledWith(usuarioId);
      expect(rendimientoSpy).toHaveBeenCalledTimes(1);
      expect(rendimientoSpy).toHaveBeenCalledWith(usuarioId);
      expect(saludPaginasSpy).not.toHaveBeenCalled();
    });
  });
});
