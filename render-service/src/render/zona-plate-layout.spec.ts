import { layoutLineasConPlaca } from './zona-plate-layout';
import * as fs from 'node:fs';
import * as path from 'node:path';

describe('layoutLineasConPlaca', () => {
  const realFontPath = findRealDejaVuFont();

  it('left-aligns every line plate at zonaX regardless of its own text width', () => {
    const lineas = layoutLineasConPlaca({
      lineas: ['Corto', 'Un poco mas largo que corto'],
      fontFilePath: realFontPath,
      fontSizePx: 40,
      zonaXPx: 54,
      zonaYPx: 159,
      zonaAnchoPx: 972,
      altoLineaPx: 54,
      placaPadPx: 18,
      align: 'izquierda',
    });

    expect(lineas).toHaveLength(2);
    expect(lineas[0].xPlacaPx).toBe(54);
    expect(lineas[1].xPlacaPx).toBe(54);
    expect(lineas[0].anchoPlacaPx).toBeLessThan(lineas[1].anchoPlacaPx);
  });

  it('insets the text by exactly placaPadPx from the plate left edge, on every line', () => {
    const lineas = layoutLineasConPlaca({
      lineas: ['Uno', 'Dos lineas'],
      fontFilePath: realFontPath,
      fontSizePx: 40,
      zonaXPx: 54,
      zonaYPx: 159,
      zonaAnchoPx: 972,
      altoLineaPx: 54,
      placaPadPx: 18,
      align: 'izquierda',
    });

    for (const linea of lineas) {
      expect(linea.xTextoPx).toBe(linea.xPlacaPx + 18);
    }
  });

  it('centers each plate independently within zonaAnchoPx when align is centro', () => {
    const lineas = layoutLineasConPlaca({
      lineas: ['Corto', 'Un titular mucho mas largo que el anterior'],
      fontFilePath: realFontPath,
      fontSizePx: 40,
      zonaXPx: 0,
      zonaYPx: 1332,
      zonaAnchoPx: 960,
      altoLineaPx: 66,
      placaPadPx: 26,
      align: 'centro',
    });

    for (const linea of lineas) {
      const centro = linea.xPlacaPx + linea.anchoPlacaPx / 2;
      expect(centro).toBeCloseTo(480, -1);
    }
    // La línea más larga tiene una placa más ancha, arrancando más a la
    // izquierda para seguir centrada.
    expect(lineas[1].anchoPlacaPx).toBeGreaterThan(lineas[0].anchoPlacaPx);
    expect(lineas[1].xPlacaPx).toBeLessThan(lineas[0].xPlacaPx);
  });

  it('stacks each line top-down by altoLineaPx, starting at zonaYPx', () => {
    const lineas = layoutLineasConPlaca({
      lineas: ['Uno', 'Dos', 'Tres'],
      fontFilePath: realFontPath,
      fontSizePx: 30,
      zonaXPx: 0,
      zonaYPx: 100,
      zonaAnchoPx: 500,
      altoLineaPx: 50,
      placaPadPx: 10,
      align: 'izquierda',
    });

    expect(lineas.map((l) => l.yPlacaPx)).toEqual([100, 150, 200]);
  });
});

function findRealDejaVuFont(): string {
  const candidates = [
    path.join(__dirname, '..', '..', 'assets', 'default', 'DejaVuSans-Bold.ttf'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    `No se encontró una fuente real de prueba en ninguno de: ${candidates.join(', ')}`,
  );
}
