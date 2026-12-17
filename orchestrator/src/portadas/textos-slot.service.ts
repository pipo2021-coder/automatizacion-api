import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  PortadaBorrador,
  PortadaBorradorDocument,
} from './portada-borrador.schema';
import {
  NotaPrensa,
  NotaPrensaDocument,
} from '../notas-prensa/nota-prensa.schema';
import { TableroService, TableroDia } from './tablero.service';
import { SlotPortada } from './candidatos';
import {
  TemplateRegistry,
  SlotTemplate,
  TemplateMeta,
  EditorIa,
} from './template-registry';
import { AjustadorIaService, NotaParaAjustar } from './ajustador-ia.service';
import { TextosNota } from './html-builder';
import { EdicionService } from './edicion.service';
import { RearmadoService } from './rearmado.service';
import { validarCampos, CampoEditado } from './textos-editados';

export interface CampoDeSlot {
  clave: string;
  tipo: 'texto' | 'lista';
  valor: string | string[];
  cantidad?: number;
  min: number;
  max: number;
  origen: 'automatico' | 'manual';
}

export interface TextosDeSlot {
  posicion: number;
  zona: string;
  nota_prensa_id: string;
  titulo_nota: string;
  campos: CampoDeSlot[];
}

// Lee y corrige a mano los textos de UN espacio de la edición en preparación.
// Sirve al mismo tablero que TableroService, pero éste no sabe nada de
// contenido (solo qué nota va en qué posición) — este service es el que
// resuelve el TEXTO de esa nota para ese slot, con el mismo criterio que ya
// usa EnvioService.armarContexto: ajustadorIa.ajustarSinIa (nunca `ajustar`,
// para no gastar una pasada de OpenAI en cada apertura del editor) + el
// override manual del borrador por encima.
@Injectable()
export class TextosSlotService {
  constructor(
    @InjectModel(PortadaBorrador.name)
    private readonly borradorModel: Model<PortadaBorradorDocument>,
    @InjectModel(NotaPrensa.name)
    private readonly notaModel: Model<NotaPrensaDocument>,
    private readonly tableroService: TableroService,
    private readonly templateRegistry: TemplateRegistry,
    private readonly ajustadorIa: AjustadorIaService,
    private readonly edicionService: EdicionService,
    private readonly rearmadoService: RearmadoService,
  ) {}

  async leer(paginaId: string, posicion: number): Promise<TextosDeSlot> {
    // La clave del borrador es la EDICIÓN en preparación, nunca fechaDeHoy()
    // — mismo bug ya documentado en TableroService.aplicarAccion.
    const fechaBorrador = await this.edicionService.enPreparacion(paginaId);
    // permitirIa: false — igual que TableroService.aplicarAccion (comentario
    // ahí: "cada clic pagaba una asignación nueva... el usuario cree que el
    // botón no hizo nada"). Sin esto, un clic de edición de texto puede
    // gatillar una pasada real del AsignadorIaService cuando el hash del pool
    // libre no matchea el cacheado — la misma llamada a OpenAI que este
    // service existe para evitar, solo que del lado del asignador de notas
    // en vez del ajustador de textos.
    const tablero = await this.tableroService.obtenerTablero(paginaId, {
      fechaBorrador,
      permitirIa: false,
    });
    const { meta, slotTemplate, slot } = this.resolverSlot(tablero, posicion);

    const nota = await this.notaModel
      .findById(slot.candidato!.notaPrensaId)
      .exec();
    if (!nota) {
      throw new NotFoundException('El espacio no tiene nota asignada');
    }

    const textosIa = await this.textosSinIa(
      nota,
      tablero,
      slotTemplate,
      meta.editor_ia,
    );
    const camposManual = await this.camposManualDe(
      paginaId,
      fechaBorrador,
      String(nota._id),
    );

    return {
      posicion,
      zona: slotTemplate.zona,
      nota_prensa_id: String(nota._id),
      titulo_nota: nota.titulo,
      campos: this.armarCampos(slotTemplate, textosIa, camposManual),
    };
  }

  async editar(
    paginaId: string,
    posicion: number,
    campos: Record<string, CampoEditado | null>,
  ): Promise<TextosDeSlot> {
    const fechaBorrador = await this.edicionService.enPreparacion(paginaId);
    // permitirIa: false — igual que TableroService.aplicarAccion (comentario
    // ahí: "cada clic pagaba una asignación nueva... el usuario cree que el
    // botón no hizo nada"). Sin esto, un clic de edición de texto puede
    // gatillar una pasada real del AsignadorIaService cuando el hash del pool
    // libre no matchea el cacheado — la misma llamada a OpenAI que este
    // service existe para evitar, solo que del lado del asignador de notas
    // en vez del ajustador de textos.
    const tablero = await this.tableroService.obtenerTablero(paginaId, {
      fechaBorrador,
      permitirIa: false,
    });
    const { meta, slotTemplate, slot } = this.resolverSlot(tablero, posicion);

    // Se valida ANTES de tocar la base: si algo no pasa, no se escribe nada.
    const errores = validarCampos(campos, slotTemplate);
    if (errores.length > 0) {
      throw new BadRequestException(
        errores.map((e) => `${e.clave}: ${e.motivo}`).join('; '),
      );
    }

    const nota = await this.notaModel
      .findById(slot.candidato!.notaPrensaId)
      .exec();
    if (!nota) {
      throw new NotFoundException('El espacio no tiene nota asignada');
    }
    const notaId = String(nota._id);

    const existentes =
      (await this.leerTextosEditados(paginaId, fechaBorrador)) ?? [];
    const entradaActual = existentes.find(
      (t) => String(t.nota_prensa_id) === notaId,
    );
    const camposActuales: Record<string, CampoEditado> = {
      ...(entradaActual?.campos ?? {}),
    };

    // Merge parcial: se aplican solo las claves que llegan; una clave
    // ausente deja el campo como estaba. `null` la borra (vuelve a la IA).
    for (const [clave, valor] of Object.entries(campos)) {
      if (valor === null) {
        delete camposActuales[clave];
      } else {
        camposActuales[clave] = valor;
      }
    }

    const otras = existentes.filter((t) => String(t.nota_prensa_id) !== notaId);
    // Si el objeto queda vacío (se borraron todos los campos editados de
    // esta nota), se elimina la entrada entera en vez de dejar un objeto
    // `campos: {}` colgado.
    const nuevasEntradas =
      Object.keys(camposActuales).length > 0
        ? [
            ...otras,
            {
              posicion,
              nota_prensa_id: new Types.ObjectId(notaId),
              campos: camposActuales,
            },
          ]
        : otras;

    await this.borradorModel
      .findOneAndUpdate(
        { pagina_id: new Types.ObjectId(paginaId), fecha: fechaBorrador },
        { $set: { textos_editados: nuevasEntradas } },
        { upsert: true, setDefaultsOnInsert: true },
      )
      .exec();

    // Si la edición ya estaba armada (corrida de las 21:00), esto la marca
    // desactualizada y programa el rearmado — sin esto el editor corrige, ve
    // bien el preview, y a las 06:00 sale el JPG viejo.
    await this.rearmadoService.programarSiHaceFalta(paginaId);

    const textosIa = await this.textosSinIa(
      nota,
      tablero,
      slotTemplate,
      meta.editor_ia,
    );
    return {
      posicion,
      zona: slotTemplate.zona,
      nota_prensa_id: notaId,
      titulo_nota: nota.titulo,
      campos: this.armarCampos(slotTemplate, textosIa, camposActuales),
    };
  }

  private resolverSlot(
    tablero: TableroDia,
    posicion: number,
  ): { meta: TemplateMeta; slotTemplate: SlotTemplate; slot: SlotPortada } {
    const { meta } = this.templateRegistry.resolver(tablero.template_slug);
    const slotTemplate = meta.slots.find((s) => s.posicion === posicion);
    if (!slotTemplate) {
      throw new NotFoundException(
        `La posición ${posicion} no existe en este template`,
      );
    }
    const slot = tablero.slots.find((s) => s.posicion === posicion);
    if (!slot?.candidato) {
      throw new NotFoundException('El espacio no tiene nota asignada');
    }
    return { meta, slotTemplate, slot };
  }

  private async textosSinIa(
    nota: {
      _id: unknown;
      titulo: string;
      cuerpo: string;
      extracto?: string;
      categoria_slug: string;
    },
    tablero: TableroDia,
    slotTemplate: SlotTemplate,
    editorIa: EditorIa | undefined,
  ): Promise<TextosNota> {
    const paraAjustar: NotaParaAjustar = {
      id: String(nota._id),
      titulo: nota.titulo,
      cuerpo: nota.cuerpo,
      extracto: nota.extracto,
      categoria: nota.categoria_slug,
    };
    // Vista previa de edición: se abre en cada click del editor, nunca puede
    // costar una pasada de OpenAI. Mismo criterio que el preview de la
    // portada — ver EnvioService.armarContexto.
    return this.ajustadorIa.ajustarSinIa(
      paraAjustar,
      tablero.template_slug,
      slotTemplate,
      editorIa,
    );
  }

  private async camposManualDe(
    paginaId: string,
    fechaBorrador: string,
    notaId: string,
  ): Promise<Record<string, CampoEditado> | undefined> {
    const entradas = await this.leerTextosEditados(paginaId, fechaBorrador);
    return entradas?.find((t) => String(t.nota_prensa_id) === notaId)?.campos;
  }

  private async leerTextosEditados(
    paginaId: string,
    fechaBorrador: string,
  ): Promise<
    | Array<{
        posicion: number;
        nota_prensa_id: unknown;
        campos: Record<string, CampoEditado>;
      }>
    | undefined
  > {
    const borrador = await this.borradorModel
      .findOne({
        pagina_id: new Types.ObjectId(paginaId),
        fecha: fechaBorrador,
      })
      .exec();
    return borrador?.textos_editados;
  }

  private armarCampos(
    slotTemplate: SlotTemplate,
    textosIa: TextosNota,
    camposManual: Record<string, CampoEditado> | undefined,
  ): CampoDeSlot[] {
    const campos: CampoDeSlot[] = [];

    for (const [clave, presupuesto] of Object.entries(
      slotTemplate.presupuestos,
    )) {
      const editado = camposManual?.[clave];
      campos.push({
        clave,
        tipo: 'texto',
        valor: editado ?? (textosIa[clave] as string) ?? '',
        min: presupuesto[0],
        max: presupuesto[1],
        origen: editado !== undefined ? 'manual' : 'automatico',
      });
    }

    for (const [clave, estructura] of Object.entries(
      slotTemplate.estructuras,
    )) {
      const editado = camposManual?.[clave];
      campos.push({
        clave,
        tipo: 'lista',
        valor: editado ?? (textosIa[clave] as string[]) ?? [],
        cantidad: estructura.cantidad,
        min: estructura.chars[0],
        max: estructura.chars[1],
        origen: editado !== undefined ? 'manual' : 'automatico',
      });
    }

    return campos;
  }
}
