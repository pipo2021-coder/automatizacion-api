import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { NotaPrensa, NotaPrensaDocument } from '../notas-prensa/nota-prensa.schema';
import { DestinoWordpress, DestinoWordpressDocument } from '../notas-prensa/destino-wordpress.schema';
import { Noticia, NoticiaDocument } from '../noticias/noticia.schema';
import { PaginaDocument } from '../paginas/pagina.schema';
import { departamentosHermanos, regionesDelGrupo } from '../noticias/regiones';
import { CandidatoPortada, FlagPortada } from './candidatos';

// Ventana de tiempo del pool propio, del relleno regional y de los flags del
// día — mismas 24h para las 3 reglas (spec §3-§4).
export const VENTANA_POOL_HORAS = 24;

@Injectable()
export class CandidatosService {
  constructor(
    @InjectModel(DestinoWordpress.name) private readonly destinoModel: Model<DestinoWordpressDocument>,
    @InjectModel(NotaPrensa.name) private readonly notaModel: Model<NotaPrensaDocument>,
    @InjectModel(Noticia.name) private readonly noticiaModel: Model<NoticiaDocument>,
  ) {}

  // `bloqueadas` son las notas que el usuario fijó a mano en el tablero. Van
  // aparte porque el pool es una VENTANA MÓVIL DE 24 HORAS: una nota bloqueada
  // a las 10:00 podía quedar fuera de la ventana para cuando corre la
  // generación de las 21:00, y entonces el bloqueo se ignoraba en silencio y
  // el espacio lo llenaba el ranking. Un bloqueo tiene que aguantar hasta que
  // la edición se arme, sin importar cuándo se publicó la nota.
  async obtenerCandidatos(
    pagina: PaginaDocument,
    totalSlots: number,
    bloqueadas: string[] = [],
  ): Promise<{ candidatos: CandidatoPortada[]; flags: FlagPortada[] }> {
    const desde = new Date(Date.now() - VENTANA_POOL_HORAS * 3600 * 1000);
    const propias = await this.poolPropio(pagina, desde);
    const { flags, extraFlags } = await this.flagsDelDia(pagina, desde, propias);
    const candidatos = [...propias, ...extraFlags];
    if (candidatos.length < totalSlots) {
      const relleno = await this.relleno(pagina, desde, candidatos, totalSlots - candidatos.length);
      candidatos.push(...relleno);
    }
    candidatos.push(...(await this.rescatarBloqueadas(pagina, candidatos, bloqueadas)));
    return { candidatos, flags };
  }

  // Notas fijadas que ya no están en el pool (envejecieron fuera de la ventana
  // de 24h): se traen por id para que el bloqueo se respete igual. Se piden
  // por el destino de ESTA página, así el texto que sale es el redactado para
  // ella — misma regla que el pool propio. Si el destino ya no existe o la
  // nota se borró, no hay nada que rescatar y el espacio vuelve a automático.
  private async rescatarBloqueadas(
    pagina: PaginaDocument,
    yaEnPool: CandidatoPortada[],
    bloqueadas: string[],
  ): Promise<CandidatoPortada[]> {
    const presentes = new Set(yaEnPool.map((c) => c.notaPrensaId));
    const faltantes = [...new Set(bloqueadas)].filter((id) => !presentes.has(id));
    if (faltantes.length === 0) return [];

    const ids = faltantes.map((id) => new Types.ObjectId(id));
    const notas = await this.notaModel.find({ _id: { $in: ids } }).exec();
    const destinos = await this.destinoModel
      .find({ pagina_id: pagina._id, nota_id: { $in: ids } })
      .exec();
    const destinoPorNota = new Map(destinos.map((d) => [String(d.nota_id), d]));
    const coberturas = await this.coberturas(notas);

    const rescatadas: CandidatoPortada[] = [];
    for (const nota of notas) {
      const destino = destinoPorNota.get(String(nota._id));
      rescatadas.push({
        notaPrensaId: String(nota._id),
        titulo: destino?.titulo_ia ?? nota.titulo,
        extracto: destino?.extracto_ia ?? nota.extracto,
        imagenPath: destino?.imagen_path ?? nota.imagenes_paths?.[0] ?? nota.imagen_path,
        cobertura: coberturas.get(String(nota._id)) ?? nota.paginas_ids.length,
        fecha: (nota as any).createdAt ?? new Date(),
        origenPool: 'propia',
      });
    }
    return rescatadas;
  }

  // Pool propio: destinos_wordpress publicados de esta página dentro de la
  // ventana → sus notas, con el contenido REDACTADO PARA ESTA PÁGINA
  // (destino.titulo_ia/extracto_ia/imagen_path), no el contenido base de la
  // nota — cae al base solo si el destino no tiene su propia versión.
  private async poolPropio(pagina: PaginaDocument, desde: Date): Promise<CandidatoPortada[]> {
    const destinos = await this.destinoModel
      .find({ pagina_id: pagina._id, estado: 'publicado', updatedAt: { $gte: desde } })
      .exec();
    if (destinos.length === 0) return [];
    const notas = await this.notaModel
      .find({ _id: { $in: destinos.map((d) => d.nota_id) } })
      .exec();
    const notasPorId = new Map(notas.map((n) => [String(n._id), n]));
    const coberturas = await this.coberturas(notas);
    const candidatos: CandidatoPortada[] = [];
    for (const destino of destinos) {
      const nota = notasPorId.get(String(destino.nota_id));
      if (!nota) continue;
      candidatos.push({
        notaPrensaId: String(nota._id),
        titulo: destino.titulo_ia ?? nota.titulo,
        extracto: destino.extracto_ia ?? nota.extracto,
        imagenPath: destino.imagen_path ?? nota.imagenes_paths?.[0] ?? nota.imagen_path,
        cobertura: coberturas.get(String(nota._id)) ?? nota.paginas_ids.length,
        fecha: (nota as any).createdAt ?? new Date(),
        origenPool: 'propia',
      });
    }
    return candidatos;
  }

  // Cobertura = cuántas páginas de la red publicaron el mismo hecho. Si la
  // nota viene de una noticia del Módulo D, se mide por paginas_publicadas de
  // esa noticia; si es una nota creada a mano (origen 'usuario', sin noticia
  // asociada), se cae a la cantidad de páginas a las que se envió la nota.
  //
  // Se resuelve para TODAS las notas de una vez. Antes era una consulta por
  // nota dentro del bucle: con ~60 notas en la ventana eso son 60 viajes a
  // Mongo, y el tablero arma este pool en cada acción del editor. Medido
  // contra producción el 2026-08-12: 1025 ms en 60 consultas contra 20 ms en
  // una sola — y el PATCH de un slot lo hacía dos veces, así que eran ~2
  // segundos de espera por cada click de mover/bloquear.
  private async coberturas(notas: NotaPrensaDocument[]): Promise<Map<string, number>> {
    const porNota = new Map<string, number>();
    if (notas.length === 0) return porNota;

    const ids = notas.map((n) => n._id);
    const noticias = await this.noticiaModel
      .find({ notas_prensa_ids: { $in: ids } }, { notas_prensa_ids: 1, paginas_publicadas: 1 })
      .exec();

    // Una noticia puede referenciar varias notas (una por página). El primer
    // documento que menciona a una nota es el que manda, igual que el
    // `findOne` que había antes: si dos noticias la mencionaran, aquella se
    // quedaba con la primera y esto conserva ese criterio.
    for (const noticia of noticias) {
      // Sin `paginas_publicadas` no se anota nada: así el bucle de abajo cae a
      // las páginas de la nota, que es lo que hacía el `?? nota.paginas_ids`
      // del código anterior. Anotar un 0 acá sería decir "ningún medio la
      // publicó" y mandaría la nota al fondo del ranking.
      if (!noticia.paginas_publicadas) continue;
      for (const notaId of noticia.notas_prensa_ids ?? []) {
        const clave = String(notaId);
        if (!porNota.has(clave)) porNota.set(clave, noticia.paginas_publicadas.length);
      }
    }

    // Nota sin noticia asociada (creada a mano): cuántas páginas la recibieron.
    for (const nota of notas) {
      const clave = String(nota._id);
      if (!porNota.has(clave)) porNota.set(clave, nota.paginas_ids.length);
    }
    return porNota;
  }

  // Flags del día: notas destacadas manualmente (destacar_portada) que
  // incluyen esta página, dentro de la ventana. Un destino despublicado para
  // ESTA página anula el flag (se descarta antes de sumarlo). Las que no
  // estaban ya en el pool propio se agregan como candidato 'propia' —
  // van sí o sí, aunque su destino WordPress siga 'pendiente' en la cola.
  private async flagsDelDia(
    pagina: PaginaDocument,
    desde: Date,
    propias: CandidatoPortada[],
  ): Promise<{ flags: FlagPortada[]; extraFlags: CandidatoPortada[] }> {
    const notasFlag = await this.notaModel
      .find({ destacar_portada: true, createdAt: { $gte: desde }, paginas_ids: pagina._id })
      .exec();
    if (notasFlag.length === 0) return { flags: [], extraFlags: [] };
    const despublicados = await this.destinoModel
      .find({
        pagina_id: pagina._id,
        nota_id: { $in: notasFlag.map((n) => n._id) },
        estado: 'despublicado',
      })
      .exec();
    const excluidas = new Set(despublicados.map((d) => String(d.nota_id)));
    const vigentes = notasFlag.filter((n) => !excluidas.has(String(n._id)));

    const yaEnPool = new Set(propias.map((c) => c.notaPrensaId));
    const extraFlags: CandidatoPortada[] = vigentes
      .filter((n) => !yaEnPool.has(String(n._id)))
      .map((n) => ({
        notaPrensaId: String(n._id),
        titulo: n.titulo,
        extracto: n.extracto,
        imagenPath: n.imagenes_paths?.[0] ?? n.imagen_path,
        cobertura: n.paginas_ids.length,
        fecha: (n as any).createdAt ?? new Date(),
        origenPool: 'propia',
      }));
    const flags: FlagPortada[] = vigentes.map((n) => ({
      notaPrensaId: String(n._id),
      posicionPreferida: n.posicion_portada,
      fecha: (n as any).createdAt ?? new Date(),
    }));
    return { flags, extraFlags };
  }

  // Relleno regional: si el pool propio + flags no llegan a totalSlots, se
  // completa con noticias publicadas de la red (que NO incluyen ya a esta
  // página) ordenadas por afinidad — región del grupo (regionesDelGrupo,
  // incluye la propia región) primero, luego hermanas de macro-región
  // (departamentosHermanos), luego el resto — y dentro de cada grupo por
  // cobertura_medios desc. Contenido BASE de la nota (nunca *_ia de destino,
  // que fue redactado para otra página). origenPool: 'relleno'.
  private async relleno(
    pagina: PaginaDocument,
    desde: Date,
    yaElegidas: CandidatoPortada[],
    cuantas: number,
  ): Promise<CandidatoPortada[]> {
    const noticias = await this.noticiaModel
      .find({
        estado: 'publicada',
        updatedAt: { $gte: desde },
        paginas_publicadas: { $ne: pagina._id },
      })
      .exec();
    const region = pagina.region ?? '';
    const grupo = new Set(regionesDelGrupo(region));
    const hermanas = new Set(departamentosHermanos(region));
    const afinidad = (n: NoticiaDocument): number =>
      grupo.has(n.region ?? '') ? 0 : hermanas.has(n.region ?? '') ? 1 : 2;
    const ordenadas = [...noticias].sort(
      (a, b) => afinidad(a) - afinidad(b) || (b.cobertura_medios ?? 1) - (a.cobertura_medios ?? 1),
    );

    const yaIds = new Set(yaElegidas.map((c) => c.notaPrensaId));
    const resultado: CandidatoPortada[] = [];
    for (const noticia of ordenadas) {
      if (resultado.length >= cuantas) break;
      const notaId = noticia.notas_prensa_ids?.[0] ?? noticia.nota_prensa_id;
      if (!notaId || yaIds.has(String(notaId))) continue;
      const nota = await this.notaModel.findById(notaId).exec();
      if (!nota) continue;
      resultado.push({
        notaPrensaId: String(nota._id),
        titulo: nota.titulo,
        extracto: nota.extracto,
        imagenPath: nota.imagenes_paths?.[0] ?? nota.imagen_path,
        cobertura: noticia.paginas_publicadas?.length ?? 1,
        fecha: (nota as any).createdAt ?? new Date(),
        origenPool: 'relleno',
      });
      yaIds.add(String(nota._id));
    }
    return resultado;
  }
}
