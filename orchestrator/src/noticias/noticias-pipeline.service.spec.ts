import { Types } from 'mongoose';
import { NoticiasPipelineService } from './noticias-pipeline.service';

function crearNoticia(extra: Partial<any> = {}): any {
  return {
    _id: new Types.ObjectId(),
    url: 'https://medio.bo/n/1',
    titulo_original: 'Titular',
    cuerpo_original: 'Cuerpo.\n\nMás cuerpo.',
    imagen_url: 'https://medio.bo/img.jpg',
    estado: 'procesando',
    intentos_ia: 0,
    paginas_publicadas: [],
    save: jest.fn(),
    ...extra,
  };
}

describe('NoticiasPipelineService', () => {
  let noticiaModel: any;
  let dedup: any;
  let ia: any;
  let publicador: any;
  let service: NoticiasPipelineService;

  beforeEach(() => {
    noticiaModel = {
      findOneAndUpdate: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }),
      distinct: jest.fn().mockResolvedValue([]),
    };
    dedup = {
      asegurarEmbeddings: jest.fn().mockResolvedValue(0),
      agruparPendientes: jest.fn().mockResolvedValue([]),
      buscarOriginalProcesada: jest.fn().mockResolvedValue(null),
    };
    ia = {
      reescribirYClasificar: jest.fn().mockResolvedValue({
        titulo: 'Nuevo', cuerpo: 'N1.\n\nN2.', region: 'La Paz', categoria: 'politica',
      }),
    };
    publicador = {
      publicar: jest.fn().mockResolvedValue({
        notasPrensaIds: [new Types.ObjectId().toString(), new Types.ObjectId().toString()],
        paginasIds: [new Types.ObjectId().toString(), new Types.ObjectId().toString()],
      }),
    };
    service = new NoticiasPipelineService(noticiaModel, dedup, ia, publicador);
  });

  it('camino feliz: extraida → reescrita → publicada con una nota por página', async () => {
    const noticia = crearNoticia();
    await service.procesarNoticia(noticia);
    expect(noticia.titulo_reescrito).toBe('Nuevo');
    expect(noticia.region).toBe('La Paz');
    // sin categoría de fuente, queda la clasificada por la IA
    expect(noticia.categoria_slug).toBe('politica');
    expect(noticia.estado).toBe('publicada');
    expect(noticia.nota_prensa_id).toBeDefined();
    expect(noticia.notas_prensa_ids).toHaveLength(2);
    expect(noticia.paginas_publicadas.length).toBe(2);
  });

  it('la categoría de la fuente (p.ej. Diez → deportes) no se pisa con la de la IA', async () => {
    const noticia = crearNoticia({ categoria_slug: 'deportes' });
    await service.procesarNoticia(noticia);
    expect(noticia.categoria_slug).toBe('deportes');
  });

  it('el hecho ya se publicó antes: no reescribe de nuevo, amplía la original', async () => {
    const original = crearNoticia({ estado: 'publicada', imagenes_url: [], cobertura_medios: 1,
      notas_prensa_ids: [], paginas_publicadas: [] });
    dedup.buscarOriginalProcesada.mockResolvedValue(original);
    noticiaModel.distinct.mockResolvedValue([new Types.ObjectId(), new Types.ObjectId()]);
    const nueva = crearNoticia({ imagen_url: 'https://otro.bo/foto.jpg' });

    await service.procesarNoticia(nueva);

    expect(nueva.estado).toBe('duplicada');
    expect(String(nueva.duplicada_de)).toBe(String(original._id));
    // la reescritura cara NO se gasta de nuevo...
    expect(ia.reescribirYClasificar).not.toHaveBeenCalled();
    // ...pero la foto y la cobertura del duplicado sí se aprovechan
    expect(original.imagenes_url).toContain('https://otro.bo/foto.jpg');
    expect(original.cobertura_medios).toBeGreaterThan(1);
    expect(publicador.publicar).toHaveBeenCalledWith(original);
    expect(original.paginas_publicadas).toHaveLength(2);
  });

  // Caso real (incendio del Parque Industrial, 2026-07-29): entre el chequeo
  // inicial y la publicación pasan minutos (una llamada a OpenAI por página),
  // y en esa ventana otra copia del mismo hecho llegó a publicarse.
  it('si el hecho se publica MIENTRAS se reescribe, no sale de nuevo: amplía', async () => {
    const original = crearNoticia({ estado: 'publicada', imagenes_url: [], cobertura_medios: 1,
      notas_prensa_ids: [], paginas_publicadas: [new Types.ObjectId()] });
    dedup.buscarOriginalProcesada
      .mockResolvedValueOnce(null) // al reclamarla todavía no existía
      .mockResolvedValueOnce(original); // apareció mientras se reescribía
    const nueva = crearNoticia();

    await service.procesarNoticia(nueva);

    expect(ia.reescribirYClasificar).toHaveBeenCalled(); // ya estaba reescrita
    expect(nueva.estado).toBe('duplicada');
    expect(publicador.publicar).not.toHaveBeenCalledWith(nueva);
    expect(publicador.publicar).toHaveBeenCalledWith(original);
  });

  it('un fallo del re-chequeo no bloquea la publicación ya reescrita', async () => {
    dedup.buscarOriginalProcesada
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('Mongo caído'));
    const noticia = crearNoticia();

    await service.procesarNoticia(noticia);

    expect(noticia.estado).toBe('publicada');
  });

  // Un fallo de publicación que alcanzó a salir en parte de la red sí se
  // amplía: publicar() excluye solo las páginas donde el hecho ya salió.
  it('amplía un error_publicacion que ya había salido en alguna página', async () => {
    const original = crearNoticia({
      estado: 'error_publicacion', imagenes_url: [], cobertura_medios: 1,
      notas_prensa_ids: [], paginas_publicadas: [new Types.ObjectId()],
    });
    dedup.buscarOriginalProcesada.mockResolvedValue(original);

    await service.procesarNoticia(crearNoticia());

    expect(publicador.publicar).toHaveBeenCalledWith(original);
  });

  it('no amplía un hecho que todavía no llegó a publicarse', async () => {
    const original = crearNoticia({ estado: 'error_publicacion', imagenes_url: [] });
    dedup.buscarOriginalProcesada.mockResolvedValue(original);
    await service.procesarNoticia(crearNoticia());
    expect(publicador.publicar).not.toHaveBeenCalled();
  });

  it('un fallo al ampliar no rompe nada: la cobertura nueva queda guardada', async () => {
    const original = crearNoticia({ estado: 'publicada', imagenes_url: [], cobertura_medios: 1 });
    dedup.buscarOriginalProcesada.mockResolvedValue(original);
    noticiaModel.distinct.mockResolvedValue([new Types.ObjectId(), new Types.ObjectId()]);
    publicador.publicar.mockRejectedValue(new Error('WordPress caído'));

    await expect(service.procesarNoticia(crearNoticia())).resolves.toBeUndefined();
    expect(original.cobertura_medios).toBe(3);
  });

  it('IA falla: vuelve a extraida con intentos_ia++; al 3er intento queda error_ia', async () => {
    ia.reescribirYClasificar.mockRejectedValue(new Error('timeout de OpenAI'));
    const noticia = crearNoticia();
    await service.procesarNoticia(noticia);
    expect(noticia.estado).toBe('extraida');
    expect(noticia.intentos_ia).toBe(1);

    const agotada = crearNoticia({ intentos_ia: 2 });
    await service.procesarNoticia(agotada);
    expect(agotada.estado).toBe('error_ia');
    expect(agotada.error_message).toContain('timeout');
  });

  it('publicación falla: error_publicacion con mensaje, la reescritura queda guardada', async () => {
    publicador.publicar.mockRejectedValue(new Error('sin páginas elegibles'));
    const noticia = crearNoticia();
    await service.procesarNoticia(noticia);
    expect(noticia.estado).toBe('error_publicacion');
    expect(noticia.error_message).toContain('sin páginas');
    expect(noticia.titulo_reescrito).toBe('Nuevo');
  });

  it('procesarPendientes procesa el líder de cada grupo y absorbe sus duplicadas', async () => {
    const lider = crearNoticia({ estado: 'extraida', imagenes_url: [] });
    const duplicada = crearNoticia({ estado: 'extraida', imagen_url: 'https://otro.bo/b.jpg' });
    dedup.agruparPendientes.mockResolvedValue([{ lider, duplicadas: [duplicada], cobertura: 2 }]);
    noticiaModel.findOneAndUpdate.mockResolvedValue(lider);

    await service.procesarPendientes();

    // reclamo atómico por _id + estado (nadie más se lo puede llevar)
    expect(noticiaModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: lider._id, estado: 'extraida' },
      { estado: 'procesando' },
      expect.objectContaining({ new: true }),
    );
    expect(lider.cobertura_medios).toBe(2);
    expect(lider.imagenes_url).toEqual(['https://otro.bo/b.jpg']);
    expect(noticiaModel.updateMany).toHaveBeenCalledWith(
      { _id: { $in: [duplicada._id] }, estado: 'extraida' },
      { estado: 'duplicada', duplicada_de: lider._id },
    );
    expect(lider.estado).toBe('publicada');
  });

  it('no procesa un líder que otro tick ya reclamó', async () => {
    const lider = crearNoticia({ estado: 'extraida' });
    dedup.agruparPendientes.mockResolvedValue([{ lider, duplicadas: [], cobertura: 1 }]);
    noticiaModel.findOneAndUpdate.mockResolvedValue(null); // ya no está en 'extraida'

    await service.procesarPendientes();

    expect(ia.reescribirYClasificar).not.toHaveBeenCalled();
  });

  it('ordenarPorPrioridad: los más cubiertos primero, con un lugar reservado para el más viejo', async () => {
    const grupo = (id: string, cobertura: number) => ({
      lider: crearNoticia({ _id: id }), duplicadas: [], cobertura,
    });
    // el primero de la lista es el más viejo (agruparPendientes ordena por createdAt)
    const viejoYSolo = grupo('viejo', 1);
    const grupos = [viejoYSolo, grupo('a', 5), grupo('b', 4), grupo('c', 3), grupo('d', 2)];

    const orden = service.ordenarPorPrioridad(grupos as any).map((g: any) => String(g.lider._id));

    expect(orden.slice(0, 4)).toEqual(['a', 'b', 'c', 'd']);
    expect(orden[4]).toBe('viejo'); // el cupo reservado evita que muera de hambre
  });

  it('vencerNoticiasViejas descarta lo que lleva demasiado en la cola', async () => {
    noticiaModel.updateMany.mockResolvedValue({ modifiedCount: 7 });
    await service.vencerNoticiasViejas();
    expect(noticiaModel.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ estado: 'extraida', createdAt: expect.objectContaining({ $lt: expect.any(Date) }) }),
      expect.objectContaining({ estado: 'descartada' }),
    );
  });

  it('dedup lanza (timeout/rate limit de OpenAI): vuelve a extraida con intentos_ia++, no gasta la reescritura', async () => {
    dedup.buscarOriginalProcesada.mockRejectedValue(new Error('timeout de OpenAI en dedup'));
    const noticia = crearNoticia();
    await service.procesarNoticia(noticia);
    expect(noticia.estado).toBe('extraida');
    expect(noticia.intentos_ia).toBe(1);
    expect(ia.reescribirYClasificar).not.toHaveBeenCalled();
    expect(publicador.publicar).not.toHaveBeenCalled();
  });

  it('dedup lanza con intentos_ia=2: queda en error_ia con mensaje', async () => {
    dedup.buscarOriginalProcesada.mockRejectedValue(new Error('timeout de OpenAI en dedup'));
    const agotada = crearNoticia({ intentos_ia: 2 });
    await service.procesarNoticia(agotada);
    expect(agotada.estado).toBe('error_ia');
    expect(agotada.error_message).toContain('timeout');
  });

  it('save final falla dos veces (Mongo caído): reintenta una vez, no relanza, queda logueado', async () => {
    // 1er save = checkpoint intermedio tras la reescritura (éxito); el save
    // final tras publicar (más su reintento) es el que falla dos veces.
    const noticia = crearNoticia({
      save: jest
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValue(new Error('mongo caído')),
    });
    await expect(service.procesarNoticia(noticia)).resolves.toBeUndefined();
    expect(noticia.save).toHaveBeenCalledTimes(3);
    expect(noticia.estado).toBe('publicada');
  });

  it('procesarPendientes: una noticia cuyo procesamiento lanza no impide procesar la siguiente del lote', async () => {
    // n1 revienta en el primer save (absorberDuplicadas, antes de cualquier
    // llamada a OpenAI) y la excepción se propaga fuera de procesarNoticia:
    // simula el "algo se cuela" que procesarPendientes debe absorber sin
    // cortar el resto del lote.
    const n1 = crearNoticia({
      save: jest.fn().mockRejectedValue(new Error('mongo caído')),
    });
    const n2 = crearNoticia();

    dedup.agruparPendientes.mockResolvedValue([
      { lider: n1, duplicadas: [], cobertura: 1 },
      { lider: n2, duplicadas: [], cobertura: 1 },
    ]);
    noticiaModel.findOneAndUpdate
      .mockResolvedValueOnce(n1)
      .mockResolvedValueOnce(n2)
      .mockResolvedValue(null);

    await expect(service.procesarPendientes()).resolves.toBeUndefined();
    expect(n2.estado).toBe('publicada');
  });

  it('onModuleInit: barre procesando → extraida (huérfanas de un proceso anterior)', async () => {
    noticiaModel.updateMany = jest.fn().mockResolvedValue({ modifiedCount: 2 });
    await service.onModuleInit();
    expect(noticiaModel.updateMany).toHaveBeenCalledWith(
      { estado: 'procesando' },
      { estado: 'extraida' },
    );
  });
});
