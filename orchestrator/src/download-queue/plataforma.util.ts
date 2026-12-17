import type { PlataformaOrigen } from '../trabajos/trabajo.schema';

const DOMINIOS: Array<{ patron: RegExp; plataforma: PlataformaOrigen }> = [
  { patron: /(^|\.)tiktok\.com$/i, plataforma: 'tiktok' },
  { patron: /(^|\.)facebook\.com$/i, plataforma: 'facebook' },
  { patron: /(^|\.)fb\.watch$/i, plataforma: 'facebook' },
  { patron: /(^|\.)fb\.com$/i, plataforma: 'facebook' },
  { patron: /(^|\.)instagram\.com$/i, plataforma: 'instagram' },
  { patron: /(^|\.)instagr\.am$/i, plataforma: 'instagram' },
];

export function detectarPlataforma(url: string): PlataformaOrigen | null {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return null;
  }
  for (const { patron, plataforma } of DOMINIOS) {
    if (patron.test(host)) {
      return plataforma;
    }
  }
  return null;
}
