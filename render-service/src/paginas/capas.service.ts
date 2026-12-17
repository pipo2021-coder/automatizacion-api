import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { Capa } from '../render/capas/capa.types';
import { limpiarUndefinedProfundo } from '../render/capas/limpiar-undefined';
import { validarCapas } from '../render/capas/validar-capas';
import { reescalarCapas } from './copiar-formato';
import { OverlayFormat } from './paginas.schema';
import { PaginasService } from './paginas.service';

export interface DocumentoCapas {
  capas: Capa[];
  canonical_width: number;
  canonical_height: number;
  capas_editadas_en?: Date;
}

@Injectable()
export class CapasService {
  constructor(private readonly paginasService: PaginasService) {}

  async obtener(paginaId: string, formato: string): Promise<DocumentoCapas> {
    const pagina = await this.paginasService.findById(paginaId);
    const overlay = this.buscarFormato(pagina.overlay_formats, formato, pagina.nombre);
    return {
      capas: overlay.capas ?? [],
      canonical_width: overlay.canonical_width,
      canonical_height: overlay.canonical_height,
      capas_editadas_en: overlay.capas_editadas_en,
    };
  }

  async guardar(
    paginaId: string,
    formato: string,
    capas: Capa[],
  ): Promise<{ capas: Capa[]; capas_editadas_en: Date }> {
    const pagina = await this.paginasService.findById(paginaId);
    // Se resuelve desde el documento, nunca desde una copia: un elemento
    // plano asignado a un DocumentArray se re-castea a un subdocumento
    // nuevo, y mutar el local se pierde en silencio (trampa ya pagada dos
    // veces en la fase 1).
    const overlay = this.buscarFormato(pagina.overlay_formats, formato, pagina.nombre);

    // El ValidationPipe global (`transform: true`) instancia cada optional
    // del DTO como key PROPIA en `undefined` en vez de omitirla — un
    // `titulo` mínimo llega acá con 13 keys en `undefined` (`opacidad`,
    // `rotacion`, `efectos`, etc., ver limpiar-undefined.ts). `capas` es
    // Mixed, así que Mongoose no las descarta al escribir, y el driver de
    // Mongo serializa `undefined` como `null`. Sin esta limpieza, cada save
    // persiste `null` donde el cliente no mandó nada — y la SEGUNDA vez que
    // el editor guarda el mismo layer (GET de esos `null`, PUT de vuelta),
    // `validarCapas` (que testea `!== undefined`, no falsy) los trata como
    // si el cliente los hubiera mandado y devuelve 400 sobre un documento
    // que el sistema mismo escribió. Limpio ANTES de validar, para que lo
    // que se valida sea EXACTAMENTE lo que se guarda y lo que se devuelve.
    const capasLimpias = limpiarUndefinedProfundo(capas);

    const problemas = validarCapas(capasLimpias, { existeArchivo: (r) => existsSync(r) });
    if (problemas.length > 0) {
      throw new BadRequestException(problemas.join(' | '));
    }

    // Orden obligatorio: primero se valida, después se escribe la pila en
    // el subdocumento, y RECIÉN ENTONCES se sella la fecha — las dos
    // asignaciones viven en el mismo `save()`, así que nunca puede
    // persistirse el sello sin la pila (o viceversa). Sellar sin haber
    // escrito `capas` dejaría a `sincronizarCapasDeFormatos`
    // (capas-desde-formato.ts) salteando el rearmado de un formato que en
    // realidad no tiene pila — 400 en cada render, para siempre.
    const sello = new Date();
    overlay.capas = capasLimpias;
    overlay.capas_editadas_en = sello;
    // `capas` es Mixed: sin esto Mongoose puede no ver el cambio.
    pagina.markModified('overlay_formats');
    await pagina.save();

    return { capas: capasLimpias, capas_editadas_en: sello };
  }

  // Arranca un formato (`formatoDestino`) desde otro que ya está compuesto
  // (`formatoOrigen`), reescalando la pila del canónico del origen al del
  // destino. Reusa `guardar` para la escritura — `guardar` YA garantiza el
  // orden validar→escribir→sellar (Constraint carried #1: nunca sellar
  // `capas_editadas_en` sin haber persistido la pila), así que
  // reimplementar ese orden acá sería duplicar una regla que ya vive en un
  // solo lugar.
  //
  // Corrección (revisión de Task 5): este método SÍ hace dos `findById` —
  // uno acá abajo para resolver origen/destino y calcular la reescala, y
  // otro DENTRO de `guardar` (que necesita releer la página para agarrar el
  // subdocumento fresco antes de escribir — ver el comentario de
  // `guardar` más abajo, es la misma trampa de re-casteo de Mongoose de
  // siempre). Es el precio de reusar `guardar` en vez de reimplementar su
  // lógica de escritura acá; el volumen de esta ruta (admin, manual, un
  // formato a la vez) no justifica evitar la segunda lectura.
  async copiarDesde(
    paginaId: string,
    formatoDestino: string,
    formatoOrigen: string,
  ): Promise<DocumentoCapas> {
    const pagina = await this.paginasService.findById(paginaId);
    // Ambos se resuelven contra el MISMO documento — buscarFormato tira
    // NotFoundException si cualquiera de los dos no existe en esta página,
    // antes de tocar nada.
    const origen = this.buscarFormato(pagina.overlay_formats, formatoOrigen, pagina.nombre);
    const destino = this.buscarFormato(pagina.overlay_formats, formatoDestino, pagina.nombre);

    const capasReescaladas = reescalarCapas(
      origen.capas ?? [],
      { w: origen.canonical_width, h: origen.canonical_height },
      { w: destino.canonical_width, h: destino.canonical_height },
    );

    // `guardar` vuelve a leer la página (findById de nuevo) y a resolver el
    // formato destino desde ESE documento fresco — la misma trampa de
    // re-casteo de Mongoose de siempre, ya cubierta por sus propios tests.
    // No hay atajo seguro para reusar el `pagina`/`destino` ya resueltos
    // acá sin reintroducir esa trampa.
    const resultado = await this.guardar(paginaId, formatoDestino, capasReescaladas);

    return {
      capas: resultado.capas,
      canonical_width: destino.canonical_width,
      canonical_height: destino.canonical_height,
      capas_editadas_en: resultado.capas_editadas_en,
    };
  }

  private buscarFormato(
    formatos: OverlayFormat[],
    formato: string,
    nombrePagina: string,
  ): OverlayFormat {
    const encontrado = formatos.find((f) => f.aspect_ratio === formato);
    if (!encontrado) {
      throw new NotFoundException(
        `La página ${nombrePagina} no tiene el formato ${formato}.`,
      );
    }
    return encontrado;
  }
}
