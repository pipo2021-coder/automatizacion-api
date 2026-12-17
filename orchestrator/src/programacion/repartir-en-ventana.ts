// Reparto de una ventana horaria entre los destinos de una programación. Pura
// (sin Nest ni Mongo) para poder probarla con un `random` determinista. Los
// tres tipos de destino (Meta, notas de prensa, columnas) la usan igual.

export const ANTICIPACION_MINIMA_MS = 2 * 60_000;
export const HORIZONTE_MAXIMO_MS = 60 * 24 * 60 * 60_000;
export const ZONA_HORARIA = 'America/La_Paz';

export interface DestinoARepartir {
  id: string;
  paginaId: string;
}

export interface VentanaEntrada {
  inicio: Date;
  fin: Date;
}

export interface OpcionesReparto {
  ahora: Date;
  espaciadoMinMs: number;
  random?: () => number;
}

export class VentanaInvalidaError extends Error {}

export function formatearLaPaz(fecha: Date): string {
  return new Intl.DateTimeFormat('es-BO', {
    timeZone: ZONA_HORARIA,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(fecha);
}

function barajar<T>(items: T[], random: () => number): T[] {
  const copia = [...items];
  for (let i = copia.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copia[i], copia[j]] = [copia[j], copia[i]];
  }
  return copia;
}

// Greedy approach: at each step, pick the page with the most remaining destinos
// that is NOT the page of the previously placed destino (unless it's the only one left).
// Within each page, shuffle its destinos first. This ensures that the two networks
// of a page (e.g., Facebook + Instagram) are never contiguous, even with unbalanced page counts.
export function ordenarSeparandoPaginas(
  destinos: DestinoARepartir[],
  random: () => number,
): DestinoARepartir[] {
  const porPagina = new Map<string, DestinoARepartir[]>();
  for (const destino of destinos) {
    const lista = porPagina.get(destino.paginaId) ?? [];
    lista.push(destino);
    porPagina.set(destino.paginaId, lista);
  }

  // Shuffle destinos within each page
  for (const [pagina, lista] of porPagina) {
    porPagina.set(pagina, barajar(lista, random));
  }

  // Greedy ordering: at each step, pick the page with most remaining destinos,
  // excluding the previous page (unless it's the only one with destinos left)
  const orden: DestinoARepartir[] = [];
  let paginaAnterior: string | null = null;

  while (orden.length < destinos.length) {
    // Find pages with remaining destinos
    const conDestinos = Array.from(porPagina.entries())
      .filter(([, lista]) => lista.length > 0)
      .map(([pagina, lista]) => ({ pagina, contar: lista.length }));

    if (conDestinos.length === 0) break;

    // Filter out the previous page if there are other options
    let candidatos = conDestinos;
    if (paginaAnterior !== null) {
      const sinAnterior = conDestinos.filter((p) => p.pagina !== paginaAnterior);
      if (sinAnterior.length > 0) {
        candidatos = sinAnterior;
      }
    }

    // Pick the page with the most remaining destinos
    const max = Math.max(...candidatos.map((p) => p.contar));
    const opciones = candidatos.filter((p) => p.contar === max).map((p) => p.pagina);

    // Break ties at random
    const paginaElegida = opciones[Math.floor(random() * opciones.length)];

    // Place a destino from that page
    const destino = porPagina.get(paginaElegida)!.shift();
    if (destino) {
      orden.push(destino);
      paginaAnterior = paginaElegida;
    }
  }

  return orden;
}

export function repartirEnVentana(
  destinos: DestinoARepartir[],
  ventana: VentanaEntrada,
  opciones: OpcionesReparto,
): Map<string, Date> {
  const random = opciones.random ?? Math.random;
  const esp = opciones.espaciadoMinMs;
  const ahoraMs = opciones.ahora.getTime();
  const inicioMs = ventana.inicio.getTime();
  const finMs = ventana.fin.getTime();
  const n = destinos.length;

  if (n === 0) {
    throw new VentanaInvalidaError('No hay destinos para programar');
  }
  if (Number.isNaN(inicioMs) || Number.isNaN(finMs)) {
    throw new VentanaInvalidaError('La fecha de programación no es válida');
  }
  if (inicioMs < ahoraMs + ANTICIPACION_MINIMA_MS) {
    throw new VentanaInvalidaError(
      `La publicación tiene que programarse al menos 2 minutos adelante (desde ${formatearLaPaz(
        new Date(ahoraMs + ANTICIPACION_MINIMA_MS),
      )})`,
    );
  }
  if (finMs < inicioMs) {
    throw new VentanaInvalidaError('El fin de la ventana no puede ser anterior al inicio');
  }
  if (finMs > ahoraMs + HORIZONTE_MAXIMO_MS) {
    throw new VentanaInvalidaError('No se puede programar a más de 60 días');
  }

  const orden = ordenarSeparandoPaginas(destinos, random);
  const ancho = finMs - inicioMs;

  // Hora exacta: solo tiene sentido para un destino, o para las dos redes de
  // un mismo render (la segunda sale un espaciado después).
  if (ancho === 0) {
    const unaSolaPagina = new Set(destinos.map((d) => d.paginaId)).size === 1;
    if (n === 1 || (n === 2 && unaSolaPagina)) {
      return new Map(orden.map((d, i) => [d.id, new Date(inicioMs + i * esp)]));
    }
  }

  if (ancho / n < esp) {
    throw new VentanaInvalidaError(
      `Para ${n} destinos la ventana tiene que terminar a las ${formatearLaPaz(
        new Date(inicioMs + n * esp),
      )} o después (al menos ${Math.ceil(esp / 1000)} s entre publicaciones)`,
    );
  }

  const tramo = ancho / n;
  return new Map(
    orden.map((d, i) => [d.id, new Date(Math.floor(inicioMs + i * tramo + random() * tramo))]),
  );
}
