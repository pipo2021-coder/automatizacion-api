// Deriva familia / subfamilia / peso de las tablas `name` y `OS/2` de un
// .ttf. Vive aparte de `fuentes.service.ts` porque es lógica pura y porque
// NO es la lectura obvia de los campos: medido contra las 49 fuentes reales
// de `assets/_fuentes-google/`, tomar familia del name ID 1 y subfamilia del
// ID 2 —la lectura de manual— produce 39 "familias" para 49 archivos, que es
// casi la lista plana que el selector agrupado viene a reemplazar.
//
// El problema es que una familia de más de 4 estilos no entra en el sistema
// de nombres viejo (ID 1/2 solo distingue Regular/Bold/Italic/Bold Italic),
// así que las fundiciones meten el peso DENTRO del ID 1 ("Alegreya Black") y
// dejan el ID 2 en "Regular". Leído literal, eso da una familia llamada
// "Alegreya Black" cuyo único estilo se llama "Regular".

export interface MetadatosFuente {
  familia: string;
  subfamilia: string;
  peso: number;
  italica: boolean;
}

// Tablas de `opentype.Font` que se usan acá, tipadas al mínimo: el objeto
// `names` de opentype.js es un diccionario de nombres por idioma y no vale
// la pena arrastrar su tipo completo hasta este módulo.
export interface NombresFuente {
  fontFamily?: Record<string, string>;
  fontSubfamily?: Record<string, string>;
  preferredFamily?: Record<string, string>;
  preferredSubfamily?: Record<string, string>;
}

export interface Os2Fuente {
  usWeightClass?: number;
  fsSelection?: number;
}

// Sufijos de estilo que aparecen pegados al final del name ID 1 cuando la
// fuente no trae los nombres tipográficos (ID 16/17). Ordenados de más
// largo a más corto: "Extra Bold" tiene que probarse antes que "Bold", si no
// "Archivo Extra Bold" quedaría como familia "Archivo Extra".
const ESTILOS_CONOCIDOS = [
  'Extra Light',
  'ExtraLight',
  'UltraLight',
  'Extra Bold',
  'ExtraBold',
  'UltraBold',
  'Semi Bold',
  'SemiBold',
  'DemiBold',
  'Regular',
  'Medium',
  'Light',
  'Black',
  'Heavy',
  'Bold',
  'Thin',
  'Book',
];

// El peso que corresponde a cada nombre de estilo. Es la fuente PREFERIDA
// sobre `usWeightClass`, no al revés — ver `pesoDe` abajo.
const PESO_POR_ESTILO: Record<string, number> = {
  thin: 100,
  extralight: 200,
  'extra light': 200,
  ultralight: 200,
  light: 300,
  regular: 400,
  book: 400,
  medium: 500,
  semibold: 600,
  'semi bold': 600,
  demibold: 600,
  bold: 700,
  extrabold: 800,
  'extra bold': 800,
  ultrabold: 800,
  black: 900,
  heavy: 900,
};

const PESO_POR_DEFECTO = 400;

// El nombre en inglés, o el primer idioma que haya. Una fuente sin la
// entrada `en` (pasa con fundiciones no anglosajonas) devolvía `undefined` y
// se perdía el dato entero.
function nombre(entrada: Record<string, string> | undefined): string | undefined {
  if (!entrada) return undefined;
  const valor = entrada.en ?? Object.values(entrada)[0];
  return typeof valor === 'string' && valor.trim() !== '' ? valor.trim() : undefined;
}

// Separa "Alegreya Sans Black" en { familia: "Alegreya Sans", estilo:
// "Black" }. Solo cuando el sufijo es un estilo conocido: "Space Grotesk" no
// se toca, y una familia que legítimamente termine en una palabra de estilo
// (no hay ninguna en la biblioteca actual) perdería esa palabra — el riesgo
// se acota exigiendo que quede algo antes del sufijo.
function partirEstiloDelNombre(id1: string): {
  familia: string;
  estilo?: string;
} {
  for (const estilo of ESTILOS_CONOCIDOS) {
    const sufijo = ` ${estilo.toLowerCase()}`;
    if (id1.toLowerCase().endsWith(sufijo)) {
      const familia = id1.slice(0, id1.length - sufijo.length).trim();
      if (familia !== '') return { familia, estilo };
    }
  }
  return { familia: id1 };
}

// `usWeightClass` NO es confiable y por eso pierde contra el nombre: los tres
// `ArchivoBlack-*.ttf` de la biblioteca declaran 400 siendo una Black, y
// ordenar por ese número los mete entre las Regular. El nombre del estilo, en
// cambio, lo escribe la fundición para que lo lea una persona. La tabla queda
// como respaldo para estilos que no estén en la lista de arriba
// ("Condensed", "Text", nombres propios de una fundición).
function pesoDe(subfamilia: string, os2: Os2Fuente | undefined): number {
  const sinItalica = subfamilia.replace(/\s*italic$/i, '').trim().toLowerCase();
  const porNombre = PESO_POR_ESTILO[sinItalica];
  if (porNombre !== undefined) return porNombre;
  return os2?.usWeightClass ?? PESO_POR_DEFECTO;
}

export function derivarMetadatos(
  nombres: NombresFuente,
  os2: Os2Fuente | undefined,
  respaldoFamilia: string,
): MetadatosFuente {
  const id1 = nombre(nombres.fontFamily);
  const id2 = nombre(nombres.fontSubfamily);
  // Los nombres TIPOGRÁFICOS (16/17) son los que describen la familia real
  // cuando existe; solo los traen las fuentes que los necesitan.
  const id16 = nombre(nombres.preferredFamily);
  const id17 = nombre(nombres.preferredSubfamily);

  const partido = id16
    ? { familia: id16, estilo: undefined }
    : partirEstiloDelNombre(id1 ?? respaldoFamilia);

  const familia = id16 ?? partido.familia;
  let subfamilia = id17 ?? partido.estilo ?? id2 ?? 'Regular';

  const italica = ((os2?.fsSelection ?? 0) & 1) === 1;
  // La cursiva vive en el ID 2 aunque el peso se haya ido al ID 1: una
  // "Alegreya Black Italic" trae ID 1 "Alegreya Black" e ID 2 "Italic", y sin
  // esto el estilo saldría como "Black" a secas, indistinguible de la recta.
  if (italica && !/italic|cursiva|it[áa]lica/i.test(subfamilia)) {
    subfamilia = `${subfamilia} Italic`;
  }

  return { familia, subfamilia, peso: pesoDe(subfamilia, os2), italica };
}
