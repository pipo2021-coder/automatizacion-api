import { Types } from 'mongoose';
import { Destino, DestinoSchema } from './destino.schema';

describe('DestinoSchema', () => {
  const DestinoModel = require('mongoose').model(
    'DestinoSchemaSpecTest',
    DestinoSchema,
  );

  function borrador(overrides: Partial<Destino> = {}) {
    return new DestinoModel({
      render_id: new Types.ObjectId(),
      pagina_id: new Types.ObjectId(),
      plataforma: 'facebook',
      ...overrides,
    });
  }

  it('validates a freshly-prepared borrador with no caption/hashtags set yet', async () => {
    await expect(borrador().validate()).resolves.toBeUndefined();
  });

  it('defaults caption to an empty string, not required', async () => {
    const doc = borrador();

    expect(doc.caption).toBe('');
    await expect(doc.validate()).resolves.toBeUndefined();
  });

  it('defaults hashtags to an empty array', async () => {
    const doc = borrador();

    expect(doc.hashtags).toEqual([]);
    await expect(doc.validate()).resolves.toBeUndefined();
  });

  it('defaults estado to borrador, incluido to true, tipo_publicacion to post', () => {
    const doc = borrador();

    expect(doc.estado).toBe('borrador');
    expect(doc.incluido).toBe(true);
    expect(doc.tipo_publicacion).toBe('post');
  });

  it('acepta el estado programado con su hora y su programacion_id', async () => {
    const doc = borrador({
      estado: 'programado',
      programado_para: new Date('2026-09-23T22:00:00Z'),
      programacion_id: 'prog-1',
    });

    await expect(doc.validate()).resolves.toBeUndefined();
    expect(doc.programado_para).toEqual(new Date('2026-09-23T22:00:00Z'));
  });
});
