export interface PaginacionOpciones {
  page?: number;
  limit?: number;
}

export interface ListadoPaginado<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export const LISTADO_LIMIT_DEFAULT = 15;
export const LISTADO_LIMIT_MAX = 100;

// Query params de paginación opcionales y retro-compatibles: sin `page` el
// endpoint responde el array plano de siempre (el frontend viejo lo espera
// así); valores no numéricos se ignoran en vez de romper con 400 — un `page`
// inválido degrada al comportamiento histórico, no a un error.
export function parsearPaginacion(
  page?: string,
  limit?: string,
): PaginacionOpciones {
  const opciones: PaginacionOpciones = {};
  if (page !== undefined) {
    const parsed = Number.parseInt(page, 10);
    if (!Number.isNaN(parsed)) {
      opciones.page = parsed;
    }
  }
  if (limit !== undefined) {
    const parsed = Number.parseInt(limit, 10);
    if (!Number.isNaN(parsed)) {
      opciones.limit = parsed;
    }
  }
  return opciones;
}

export function normalizarPaginacion(opciones: PaginacionOpciones): {
  page: number;
  limit: number;
} {
  return {
    page: Math.max(1, opciones.page ?? 1),
    limit: Math.min(
      LISTADO_LIMIT_MAX,
      Math.max(1, opciones.limit ?? LISTADO_LIMIT_DEFAULT),
    ),
  };
}
