import { createHash } from 'node:crypto';

// El slug lo generamos NOSOTROS y lo mandamos explícito a cada sitio. Si se
// deja que WordPress lo derive del `name`, la búsqueda preventiva por slug
// puede resolver en unos medios y fallar en otros (ver el contrato).
export function slugColumnista(nombre: string): string {
  return nombre
    .normalize('NFD')
    // Rango de diacríticos combinantes, escapado a propósito: el literal es
    // invisible en el editor y se pierde en cualquier copiado.
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export interface DatosHashColumnista {
  nombre: string;
  cargo?: string;
  bio?: string;
  foto_path?: string;
}

// Lo que decide si un sitio ya está sincronizado. El separador \u0000 evita que
// campos corridos den el mismo hash (ver test).
export function hashColumnista(datos: DatosHashColumnista): string {
  return createHash('sha256')
    .update(
      [datos.nombre, datos.cargo ?? '', datos.bio ?? '', datos.foto_path ?? ''].join('\u0000'),
    )
    .digest('hex');
}
