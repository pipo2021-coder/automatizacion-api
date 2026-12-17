import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITMO = 'aes-256-gcm';
const IV_LENGTH_BYTES = 12;
const TAG_LENGTH_BYTES = 16;

export function cifrar(texto: string, claveHex: string): string {
  const clave = Buffer.from(claveHex, 'hex');
  const iv = randomBytes(IV_LENGTH_BYTES);
  const cipher = createCipheriv(ALGORITMO, clave, iv);
  const cifrado = Buffer.concat([cipher.update(texto, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, cifrado]).toString('base64');
}

export function descifrar(textoCifrado: string, claveHex: string): string {
  const clave = Buffer.from(claveHex, 'hex');
  const datos = Buffer.from(textoCifrado, 'base64');
  const iv = datos.subarray(0, IV_LENGTH_BYTES);
  const tag = datos.subarray(IV_LENGTH_BYTES, IV_LENGTH_BYTES + TAG_LENGTH_BYTES);
  const cifrado = datos.subarray(IV_LENGTH_BYTES + TAG_LENGTH_BYTES);
  const decipher = createDecipheriv(ALGORITMO, clave, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(cifrado), decipher.final()]).toString('utf8');
}

export interface WordpressSitio {
  url: string;
  usuario: string;
  appPassword: string;
}

export function resolverSitioWordpress(
  pagina: {
    wordpress_url?: string;
    wordpress_usuario?: string;
    wordpress_app_password_cifrado?: string;
  },
  claveHex: string,
): WordpressSitio {
  if (
    !pagina.wordpress_url ||
    !pagina.wordpress_usuario ||
    !pagina.wordpress_app_password_cifrado
  ) {
    throw new Error('La página no tiene credenciales de WordPress configuradas');
  }
  return {
    url: pagina.wordpress_url,
    usuario: pagina.wordpress_usuario,
    appPassword: descifrar(pagina.wordpress_app_password_cifrado, claveHex),
  };
}
