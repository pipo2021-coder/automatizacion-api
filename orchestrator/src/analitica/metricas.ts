import { PuntoDiario } from './ga-client';

export interface Variacion {
  valor: number;
  anterior: number;
  // null cuando no hay contra qué comparar (base 0): un "+100%" contra cero es
  // un número inventado, y en un reporte que se lee de un vistazo miente peor
  // que un guion.
  porcentaje: number | null;
}

export function variacion(valor: number, anterior: number): Variacion {
  return {
    valor,
    anterior,
    porcentaje: anterior > 0 ? ((valor - anterior) / anterior) * 100 : null,
  };
}

// Proyección POR RITMO, no un pronóstico: lo que va del mes, repartido en los
// días transcurridos, extendido a los días que faltan. Sirve para responder
// "¿vamos mejor o peor que el mes pasado?" y nada más — si mañana una nota
// explota en Facebook, esta cuenta ya no vale. El PDF lo dice con esas
// palabras; no se muestra como dato duro.
export function proyeccionDeCierre(
  acumuladoDelMes: number,
  diasTranscurridos: number,
  diasDelMes: number,
): number | null {
  if (diasTranscurridos <= 0 || diasDelMes <= 0) return null;
  return Math.round((acumuladoDelMes / diasTranscurridos) * diasDelMes);
}

// Tendencia de la serie por mínimos cuadrados, en usuarios por día. Positiva =
// crece. Se usa para la flecha del gráfico de 30 días, no para proyectar: una
// recta sobre 30 días de tráfico de noticias es demasiado ruidosa para eso.
export function pendienteDiaria(serie: PuntoDiario[]): number | null {
  const puntos = serie.filter((p) => Number.isFinite(p.usuarios));
  if (puntos.length < 2) return null;
  const n = puntos.length;
  const sumaX = (n * (n - 1)) / 2;
  const sumaY = puntos.reduce((acc, p) => acc + p.usuarios, 0);
  const sumaXY = puntos.reduce((acc, p, i) => acc + i * p.usuarios, 0);
  const sumaX2 = puntos.reduce((acc, _p, i) => acc + i * i, 0);
  const denominador = n * sumaX2 - sumaX * sumaX;
  if (denominador === 0) return null;
  return (n * sumaXY - sumaX * sumaY) / denominador;
}

// Suma de la serie acotada a un rango de fechas (inclusive), para armar los
// acumulados del mes sin pedirle a GA4 una consulta más por sitio.
export function sumarEntre(
  serie: PuntoDiario[],
  desde: string,
  hasta: string,
  campo: 'usuarios' | 'sesiones' = 'usuarios',
): number {
  return serie
    .filter((p) => p.fecha >= desde && p.fecha <= hasta)
    .reduce((acc, p) => acc + p[campo], 0);
}

export function buscarDia(serie: PuntoDiario[], fecha: string): PuntoDiario | undefined {
  return serie.find((p) => p.fecha === fecha);
}

// "1.234" / "12.345" — separador de miles con punto, como se escribe en
// Bolivia. Los decimales no aportan nada en un reporte de tráfico.
export function formatearEntero(valor: number): string {
  return Math.round(valor).toLocaleString('es-BO');
}

export function formatearPorcentaje(porcentaje: number | null): string {
  if (porcentaje === null) return '—';
  const signo = porcentaje > 0 ? '+' : '';
  return `${signo}${porcentaje.toFixed(1)}%`;
}

// "3m 24s": la duración media de sesión en segundos no se lee de un vistazo.
export function formatearDuracion(segundos: number): string {
  const total = Math.max(0, Math.round(segundos));
  const minutos = Math.floor(total / 60);
  return minutos > 0 ? `${minutos}m ${total % 60}s` : `${total}s`;
}
