import { derivarMetadatos } from './fuentes-metadatos';

// Los casos de abajo NO son inventados: cada uno sale de medir un archivo
// real de `assets/_fuentes-google/` con opentype.js (49 fuentes, 2026-09-02).
// El nombre del archivo va en el título del test para poder volver a
// medirlo.
const nombres = (
  id1?: string,
  id2?: string,
  id16?: string,
  id17?: string,
) => ({
  fontFamily: id1 === undefined ? undefined : { en: id1 },
  fontSubfamily: id2 === undefined ? undefined : { en: id2 },
  preferredFamily: id16 === undefined ? undefined : { en: id16 },
  preferredSubfamily: id17 === undefined ? undefined : { en: id17 },
});

describe('derivarMetadatos', () => {
  describe('familia y estilo', () => {
    it('usa los nombres tipográficos cuando existen (Alegreya-black.ttf)', () => {
      const m = derivarMetadatos(
        nombres('Alegreya Black', 'Regular', 'Alegreya', 'Black'),
        { usWeightClass: 900, fsSelection: 0 },
        'Alegreya-black.ttf',
      );

      expect(m.familia).toBe('Alegreya');
      expect(m.subfamilia).toBe('Black');
    });

    // El caso que rompe la lectura de manual: sin ID 16/17, el peso vive
    // pegado al ID 1 y el ID 2 dice "Regular". Leerlo literal da una familia
    // "Alegreya Sans Black" con un único estilo llamado "Regular".
    it('parte el estilo pegado al nombre cuando no hay ID 16/17 (AlegreyaSans-black.ttf)', () => {
      const m = derivarMetadatos(
        nombres('Alegreya Sans Black', 'Regular'),
        { usWeightClass: 900, fsSelection: 0 },
        'AlegreyaSans-black.ttf',
      );

      expect(m.familia).toBe('Alegreya Sans');
      expect(m.subfamilia).toBe('Black');
    });

    it('no parte un nombre que no termina en un estilo (SpaceGrotesk-bold.ttf)', () => {
      const m = derivarMetadatos(
        nombres('Space Grotesk', 'Bold'),
        { usWeightClass: 700, fsSelection: 0 },
        'SpaceGrotesk-bold.ttf',
      );

      expect(m.familia).toBe('Space Grotesk');
      expect(m.subfamilia).toBe('Bold');
    });

    // "Extra Bold" antes que "Bold": con el orden al revés, la familia
    // quedaría "Archivo Extra".
    it('prefiere el sufijo de estilo más largo', () => {
      const m = derivarMetadatos(
        nombres('Archivo Extra Bold', 'Regular'),
        { usWeightClass: 800, fsSelection: 0 },
        'x.ttf',
      );

      expect(m.familia).toBe('Archivo');
      expect(m.subfamilia).toBe('Extra Bold');
    });

    it('no deja la familia vacía si el nombre ES solo un estilo', () => {
      const m = derivarMetadatos(nombres('Black', 'Regular'), undefined, 'x.ttf');

      expect(m.familia).toBe('Black');
    });

    it('cae al nombre de archivo si la fuente no declara familia', () => {
      const m = derivarMetadatos({}, undefined, 'SinNombre.ttf');

      expect(m.familia).toBe('SinNombre.ttf');
      expect(m.subfamilia).toBe('Regular');
    });

    it('toma el primer idioma disponible si no hay entrada en inglés', () => {
      const m = derivarMetadatos(
        { fontFamily: { es: 'Tipografía Propia' }, fontSubfamily: { es: 'Negrita' } },
        undefined,
        'x.ttf',
      );

      expect(m.familia).toBe('Tipografía Propia');
      expect(m.subfamilia).toBe('Negrita');
    });
  });

  describe('peso', () => {
    // El hallazgo que obliga a que el nombre le gane a la tabla: los tres
    // ArchivoBlack-*.ttf reales declaran usWeightClass 400 siendo Black. Con
    // la tabla mandando, el selector los ordena entre las Regular.
    it('el nombre del estilo le gana a usWeightClass cuando difieren (ArchivoBlack-black.ttf)', () => {
      const m = derivarMetadatos(
        nombres('Archivo Black', 'Regular'),
        { usWeightClass: 400, fsSelection: 0 },
        'ArchivoBlack-black.ttf',
      );

      expect(m.peso).toBe(900);
    });

    it('usa usWeightClass para un estilo que no está en la tabla de nombres', () => {
      const m = derivarMetadatos(
        nombres('Roboto', 'Condensed'),
        { usWeightClass: 300, fsSelection: 0 },
        'x.ttf',
      );

      expect(m.subfamilia).toBe('Condensed');
      expect(m.peso).toBe(300);
    });

    it('cae a 400 sin tabla OS/2 ni estilo conocido', () => {
      const m = derivarMetadatos(nombres('Roboto', 'Condensed'), undefined, 'x.ttf');

      expect(m.peso).toBe(400);
    });

    it.each([
      ['Thin', 100],
      ['Light', 300],
      ['Regular', 400],
      ['Medium', 500],
      ['SemiBold', 600],
      ['Bold', 700],
      ['Black', 900],
    ])('ordena %s como %i', (estilo, peso) => {
      expect(
        derivarMetadatos(nombres('Familia', estilo), undefined, 'x.ttf').peso,
      ).toBe(peso);
    });
  });

  describe('cursiva', () => {
    it('la marca desde fsSelection', () => {
      const m = derivarMetadatos(
        nombres('Alegreya', 'Italic'),
        { usWeightClass: 400, fsSelection: 1 },
        'x.ttf',
      );

      expect(m.italica).toBe(true);
    });

    // Sin esto, una "Alegreya Black Italic" (ID 1 con el peso, ID 2 con la
    // cursiva) sale como "Black" a secas: el mismo rótulo que la recta.
    it('agrega Italic al estilo cuando el peso se comió el ID 1', () => {
      const m = derivarMetadatos(
        nombres('Alegreya Black', 'Italic'),
        { usWeightClass: 900, fsSelection: 1 },
        'x.ttf',
      );

      expect(m.familia).toBe('Alegreya');
      expect(m.subfamilia).toBe('Black Italic');
      expect(m.peso).toBe(900);
    });

    it('no lo duplica si el estilo ya lo dice', () => {
      const m = derivarMetadatos(
        nombres('Alegreya', 'Bold Italic'),
        { usWeightClass: 700, fsSelection: 1 },
        'x.ttf',
      );

      expect(m.subfamilia).toBe('Bold Italic');
      expect(m.peso).toBe(700);
    });
  });
});
