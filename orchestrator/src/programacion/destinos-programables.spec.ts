// Contra un Mongo REAL: lo que se prueba acá es la atomicidad del reclamo, y un
// mock no puede demostrarla. Corre solo con MONGO_TEST_URL (en esta máquina:
// el contenedor `clipper-mongo-test`, `mongodb://localhost:27117/...`).
// Sin la variable el describe se saltea — la suite normal no depende de Mongo.
import mongoose, { Connection, Model, Types } from 'mongoose';
import {
  DestinoWordpressDocument,
  DestinoWordpressEstado,
  DestinoWordpressSchema,
} from '../notas-prensa/destino-wordpress.schema';
import {
  asignarHorarios,
  cancelarProgramados,
  reclamarProgramado,
  reclamarVencido,
} from './destinos-programables';

const url = process.env.MONGO_TEST_URL;
const describeConMongo = url ? describe : describe.skip;

describeConMongo('destinos-programables (Mongo real)', () => {
  let conexion: Connection;
  let modelo: Model<DestinoWordpressDocument>;

  beforeAll(async () => {
    conexion = await mongoose.createConnection(url!).asPromise();
    modelo = conexion.model<DestinoWordpressDocument>(
      'DestinoProgramableTest',
      DestinoWordpressSchema,
      `destinos_programables_test_${Date.now()}`,
    );
  });

  afterAll(async () => {
    await modelo.collection.drop().catch(() => undefined);
    await conexion.close();
  });

  beforeEach(async () => {
    await modelo.deleteMany({});
  });

  const crear = (estado: DestinoWordpressEstado, programado_para?: Date) =>
    modelo.create({
      nota_id: new Types.ObjectId(),
      pagina_id: new Types.ObjectId(),
      estado,
      intentos: 0,
      programado_para,
    });

  it('dos liberadores en paralelo sobre 100 vencidos: cada destino se reclama una sola vez', async () => {
    const pasado = new Date(Date.now() - 60_000);
    await modelo.insertMany(
      Array.from({ length: 100 }, () => ({
        nota_id: new Types.ObjectId(),
        pagina_id: new Types.ObjectId(),
        estado: 'programado',
        intentos: 0,
        programado_para: pasado,
      })),
    );

    const liberar = async () => {
      const ids: string[] = [];
      for (;;) {
        const doc = await reclamarVencido<DestinoWordpressDocument>(modelo, new Date());
        if (!doc) return ids;
        ids.push(String(doc._id));
      }
    };
    const [a, b] = await Promise.all([liberar(), liberar()]);

    const todos = [...a, ...b];
    expect(todos).toHaveLength(100);
    expect(new Set(todos).size).toBe(100);
    expect(await modelo.countDocuments({ estado: 'pendiente' })).toBe(100);
  });

  it('reclamarVencido no toca los que todavía no llegaron a su hora', async () => {
    await crear('programado', new Date(Date.now() + 3_600_000));
    expect(await reclamarVencido(modelo, new Date())).toBeNull();
  });

  it('reclamarVencido conserva programado_para como registro', async () => {
    const hora = new Date(Date.now() - 1_000);
    await crear('programado', hora);
    const doc = await reclamarVencido(modelo, new Date());
    expect(doc!.estado).toBe('pendiente');
    expect(doc!.programado_para).toEqual(hora);
  });

  it('asignarHorarios no pisa un destino que ya salió de los estados de origen', async () => {
    const ya = await crear('pendiente');
    const libre = await crear('programado', new Date(Date.now() + 60_000));
    const hora = new Date(Date.now() + 7_200_000);

    const programados = await asignarHorarios<DestinoWordpressDocument>(
      modelo,
      new Map([
        [String(ya._id), hora],
        [String(libre._id), hora],
      ]),
      ['programado'],
    );

    expect(programados.map((d) => String(d._id))).toEqual([String(libre._id)]);
    expect((await modelo.findById(ya._id))!.estado).toBe('pendiente');
    expect(programados[0].programacion_id).toEqual(expect.any(String));
  });

  it('reclamarProgramado gana una sola vez aunque se llame dos veces', async () => {
    const doc = await crear('programado', new Date(Date.now() + 60_000));
    const [a, b] = await Promise.all([
      reclamarProgramado(modelo, { _id: doc._id }),
      reclamarProgramado(modelo, { _id: doc._id }),
    ]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    const final = await modelo.findById(doc._id);
    expect(final!.programado_para).toBeUndefined();
  });

  it('cancelarProgramados solo cancela los programados del filtro', async () => {
    const notaId = new Types.ObjectId();
    await modelo.create([
      { nota_id: notaId, pagina_id: new Types.ObjectId(), estado: 'programado', intentos: 0, programado_para: new Date() },
      { nota_id: notaId, pagina_id: new Types.ObjectId(), estado: 'publicado', intentos: 0 },
    ]);

    const cancelados = await cancelarProgramados(modelo, { nota_id: notaId }, 'despublicado');

    expect(cancelados).toHaveLength(1);
    expect(cancelados[0].estado).toBe('despublicado');
    expect(cancelados[0].programado_para).toBeUndefined();
    expect(await modelo.countDocuments({ nota_id: notaId, estado: 'publicado' })).toBe(1);
  });
});
