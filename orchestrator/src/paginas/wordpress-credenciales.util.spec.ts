import { cifrar, descifrar, resolverSitioWordpress } from './wordpress-credenciales.util';

const CLAVE_TEST = '0'.repeat(64); // 32 bytes en hex, no es una clave real

describe('wordpress-credenciales.util', () => {
  describe('cifrar/descifrar', () => {
    it('descifra exactamente el texto original', () => {
      const cifrado = cifrar('mi-app-password-real', CLAVE_TEST);
      expect(descifrar(cifrado, CLAVE_TEST)).toBe('mi-app-password-real');
    });

    it('produce un cifrado distinto en cada llamada (IV aleatorio)', () => {
      const primero = cifrar('mismo-texto', CLAVE_TEST);
      const segundo = cifrar('mismo-texto', CLAVE_TEST);
      expect(primero).not.toBe(segundo);
      expect(descifrar(primero, CLAVE_TEST)).toBe('mismo-texto');
      expect(descifrar(segundo, CLAVE_TEST)).toBe('mismo-texto');
    });

    it('falla al descifrar con una clave distinta', () => {
      const cifrado = cifrar('secreto', CLAVE_TEST);
      const otraClave = '1'.repeat(64);
      expect(() => descifrar(cifrado, otraClave)).toThrow();
    });
  });

  describe('resolverSitioWordpress', () => {
    it('devuelve el sitio con el password descifrado', () => {
      const appPasswordCifrado = cifrar('app-password-real', CLAVE_TEST);
      const pagina = {
        wordpress_url: 'http://localhost:8086',
        wordpress_usuario: 'admin',
        wordpress_app_password_cifrado: appPasswordCifrado,
      };

      const sitio = resolverSitioWordpress(pagina, CLAVE_TEST);

      expect(sitio).toEqual({
        url: 'http://localhost:8086',
        usuario: 'admin',
        appPassword: 'app-password-real',
      });
    });

    it('lanza un error si falta alguna credencial', () => {
      expect(() =>
        resolverSitioWordpress({ wordpress_url: 'http://localhost:8086' }, CLAVE_TEST),
      ).toThrow();
    });
  });
});
