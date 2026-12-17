import { createHmac, timingSafeEqual } from 'node:crypto';

const VENTANA_VALIDEZ_SEGUNDOS = 600;

export function firmarMedia(
  renderId: string,
  secret: string,
  ahoraMs: number = Date.now(),
): { exp: number; sig: string } {
  const exp = Math.floor(ahoraMs / 1000) + VENTANA_VALIDEZ_SEGUNDOS;
  return { exp, sig: firmar(renderId, exp, secret) };
}

export function validarFirmaMedia(
  renderId: string,
  exp: number,
  sig: string,
  secret: string,
  ahoraMs: number = Date.now(),
): boolean {
  if (Math.floor(ahoraMs / 1000) > exp) {
    return false;
  }

  const esperado = Buffer.from(firmar(renderId, exp, secret), 'hex');
  let recibido: Buffer;
  try {
    recibido = Buffer.from(sig, 'hex');
  } catch {
    return false;
  }

  if (esperado.length !== recibido.length) {
    return false;
  }

  return timingSafeEqual(esperado, recibido);
}

function firmar(renderId: string, exp: number, secret: string): string {
  return createHmac('sha256', secret)
    .update(`${renderId}:${exp}`)
    .digest('hex');
}
