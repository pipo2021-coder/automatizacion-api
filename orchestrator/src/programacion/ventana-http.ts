import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ProgramarVentanaDto } from './dto/programar.dto';
import {
  DestinoARepartir,
  repartirEnVentana,
  VentanaEntrada,
  VentanaInvalidaError,
} from './repartir-en-ventana';

// Mismo valor que ya espacia el fan-out de publicar() en PublicacionesService.
export function espaciadoMinimoMs(config: ConfigService): number {
  return Number(config.get<string>('PUBLICACION_ESPACIADO_MS') ?? '20000');
}

export function ventanaDeCampos(inicio?: string, fin?: string): VentanaEntrada | undefined {
  if (inicio === undefined && fin === undefined) {
    return undefined;
  }
  if (inicio === undefined || fin === undefined) {
    throw new BadRequestException(
      'Para programar hay que mandar programar_inicio y programar_fin',
    );
  }
  return { inicio: new Date(inicio), fin: new Date(fin) };
}

export function ventanaDeDto(dto: ProgramarVentanaDto): VentanaEntrada {
  return { inicio: new Date(dto.inicio), fin: new Date(dto.fin) };
}

export function repartirOBadRequest(
  destinos: DestinoARepartir[],
  ventana: VentanaEntrada,
  config: ConfigService,
  ahora: Date = new Date(),
): Map<string, Date> {
  try {
    return repartirEnVentana(destinos, ventana, {
      ahora,
      espaciadoMinMs: espaciadoMinimoMs(config),
    });
  } catch (error) {
    if (error instanceof VentanaInvalidaError) {
      throw new BadRequestException(error.message);
    }
    throw error;
  }
}
