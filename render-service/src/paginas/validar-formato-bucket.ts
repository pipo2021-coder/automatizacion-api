import { BadRequestException } from '@nestjs/common';
import { ASPECT_RATIO_BUCKETS, AspectRatioBucket } from '../render/geometry';

// Los SIETE buckets, no los 4 físicos de FORMATOS_VALIDOS
// (linea-grafica.controller.ts) — ver Restricción #1 de la Task 3.
// Compartido por todos los controllers de `paginas/` que operan sobre el
// documento de capas de un formato (hoy CapasController y MedirController)
// — vivía duplicado byte por byte en cada uno; extraído acá para que no
// pueda divergir el día que un tercer controller lo necesite.
export function validarFormatoBucket(formato: string): void {
  if (!ASPECT_RATIO_BUCKETS.includes(formato as AspectRatioBucket)) {
    throw new BadRequestException(
      `Formato inválido: "${formato}". Debe ser uno de: ${ASPECT_RATIO_BUCKETS.join(', ')}.`,
    );
  }
}
