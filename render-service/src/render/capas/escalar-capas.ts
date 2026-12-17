import { CapaContenido, CapaTexto } from './capa.types';

// Mismo redondeo que computeScaledTextGeometry (geometry.ts): entero por
// campo, no un factor aplicado al final.
function escalar(valor: number | undefined, scale: number): number | undefined {
  return valor === undefined ? undefined : Math.round(valor * scale);
}

// Los campos de una capa de texto que son MEDIDAS y por lo tanto se escalan.
// Todo lo demás (colores, familia de fuente, alineación, tipo de placa,
// alfa) pasa intacto.
//
// Los campos del chip se escalan en la misma pasada, sobre el objeto
// literal: TypeScript no estrecha un genérico `T extends CapaTexto` con un
// `if (x.tipo === 'chip')`, así que asignar después del spread no compila.
export function escalarCapaTexto<T extends CapaTexto>(
  capa: T,
  scale: number,
): T {
  const propiosDelChip =
    capa.tipo === 'chip'
      ? {
          pad_x: escalar(capa.pad_x, scale),
          radio: escalar(capa.radio, scale),
          margen: escalar(capa.margen, scale),
          max_width: escalar(capa.max_width, scale),
        }
      : {};

  return {
    ...capa,
    x: Math.round(capa.x * scale),
    y: Math.round(capa.y * scale),
    w: Math.round(capa.w * scale),
    h: Math.round(capa.h * scale),
    tamano: Math.round(capa.tamano * scale),
    interlineado: escalar(capa.interlineado, scale),
    placa_pad: escalar(capa.placa_pad, scale),
    placa_alto: escalar(capa.placa_alto, scale),
    halo_radio: escalar(capa.halo_radio, scale),
    // El desplazamiento de la sombra está en canónicas como `placa_pad`: sin
    // escalarlo, la misma sombra se ve el doble de lejos en un render de
    // media resolución que en uno completo.
    sombra_dx: escalar(capa.sombra_dx, scale),
    sombra_dy: escalar(capa.sombra_dy, scale),
    ...propiosDelChip,
  };
}

export function escalarRect(
  capa: CapaContenido,
  scale: number,
): { x: number; y: number; w: number; h: number } {
  return {
    x: Math.round(capa.x * scale),
    y: Math.round(capa.y * scale),
    w: Math.round(capa.w * scale),
    h: Math.round(capa.h * scale),
  };
}
