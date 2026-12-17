import { BadRequestException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { Columna } from '../opinion/columna.schema';
import { DestinoColumna } from '../opinion/destino-columna.schema';
import { DestinoWordpress } from '../notas-prensa/destino-wordpress.schema';
import { NotaPrensa } from '../notas-prensa/nota-prensa.schema';
import { Pagina } from '../paginas/pagina.schema';
import { Destino } from '../publicaciones/destino.schema';
import { RenderJob } from '../trabajos/render-job.schema';
import { Trabajo } from '../trabajos/trabajo.schema';
import { ProgramacionCalendarioService } from './programacion-calendario.service';

// Cadena de query de Mongoose: find().select().lean().exec() en cualquier orden.
const consulta = (resultado: unknown[]) => {
  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.sort = () => q;
  q.lean = () => q;
  q.exec = async () => resultado;
  return q;
};

describe('ProgramacionCalendarioService', () => {
  const paginaId = new Types.ObjectId();
  const dueño = new Types.ObjectId();
  const otro = new Types.ObjectId();
  const trabajoPropio = { _id: new Types.ObjectId(), usuario_id: dueño, contexto: 'Trabajo propio' };
  const trabajoAjeno = { _id: new Types.ObjectId(), usuario_id: otro, contexto: 'Trabajo ajeno' };
  const renderPropio = { _id: new Types.ObjectId(), trabajo_id: trabajoPropio._id };
  const renderAjeno = { _id: new Types.ObjectId(), trabajo_id: trabajoAjeno._id };
  const hora = (h: number) => new Date(Date.UTC(2026, 8, 23, h));
  const notaId = new Types.ObjectId();

  const destinosMeta = [
    { _id: new Types.ObjectId(), render_id: renderPropio._id, pagina_id: paginaId, plataforma: 'facebook', tipo_publicacion: 'reel', programado_para: hora(20), programacion_id: 'p1' },
    { _id: new Types.ObjectId(), render_id: renderAjeno._id, pagina_id: paginaId, plataforma: 'instagram', tipo_publicacion: 'post', programado_para: hora(21), programacion_id: 'p2' },
  ];
  const destinosNota = [
    { _id: new Types.ObjectId(), nota_id: notaId, pagina_id: paginaId, programado_para: hora(19), programacion_id: 'p3' },
  ];

  async function crear() {
    const moduleRef = await Test.createTestingModule({
      providers: [
        ProgramacionCalendarioService,
        { provide: getModelToken(Destino.name), useValue: { find: () => consulta(destinosMeta) } },
        { provide: getModelToken(RenderJob.name), useValue: { find: () => consulta([renderPropio, renderAjeno]) } },
        { provide: getModelToken(Trabajo.name), useValue: { find: () => consulta([trabajoPropio, trabajoAjeno]) } },
        { provide: getModelToken(DestinoWordpress.name), useValue: { find: () => consulta(destinosNota) } },
        { provide: getModelToken(NotaPrensa.name), useValue: { find: () => consulta([{ _id: notaId, titulo: 'Nota' }]) } },
        { provide: getModelToken(DestinoColumna.name), useValue: { find: () => consulta([]) } },
        { provide: getModelToken(Columna.name), useValue: { find: () => consulta([]) } },
        { provide: getModelToken(Pagina.name), useValue: { find: () => consulta([{ _id: paginaId, nombre: 'Radar Illimani' }]) } },
      ],
    }).compile();
    return moduleRef.get(ProgramacionCalendarioService);
  }

  it('render ve solo lo de Meta de sus trabajos, ordenado por hora', async () => {
    const service = await crear();
    const items = await service.listar(
      { sub: dueño.toString(), email: 'a@b.c', rol: 'regular', permisos: ['render'] },
      hora(0),
      hora(23),
    );
    expect(items).toEqual([
      expect.objectContaining({
        tipo: 'meta',
        titulo: 'Trabajo propio',
        plataforma: 'facebook',
        tipoPublicacion: 'reel',
        paginaNombre: 'Radar Illimani',
        programadoPara: hora(20).toISOString(),
        programacionId: 'p1',
        padreId: trabajoPropio._id.toString(),
      }),
    ]);
  });

  it('prensa ve notas y columnas, no Meta', async () => {
    const service = await crear();
    const items = await service.listar(
      { sub: 'x', email: 'a@b.c', rol: 'regular', permisos: ['prensa'] },
      hora(0),
      hora(23),
    );
    expect(items.map((i) => i.tipo)).toEqual(['nota_prensa']);
    expect(items[0]).toEqual(expect.objectContaining({ titulo: 'Nota', plataforma: 'wordpress' }));
  });

  it('admin ve todo, de cualquier dueño', async () => {
    const service = await crear();
    const items = await service.listar({ sub: 'x', email: 'a@b.c', rol: 'admin' }, hora(0), hora(23));
    expect(items.map((i) => i.programadoPara)).toEqual([
      hora(19).toISOString(),
      hora(20).toISOString(),
      hora(21).toISOString(),
    ]);
  });

  it('un rango de más de 62 días es un 400', async () => {
    const service = await crear();
    await expect(
      service.listar({ sub: 'x', email: 'a@b.c', rol: 'admin' }, hora(0), new Date(hora(0).getTime() + 63 * 86_400_000)),
    ).rejects.toThrow(BadRequestException);
  });

  it('hasta anterior a desde es un 400', async () => {
    const service = await crear();
    await expect(
      service.listar({ sub: 'x', email: 'a@b.c', rol: 'admin' }, hora(10), hora(9)),
    ).rejects.toThrow(BadRequestException);
  });
});
