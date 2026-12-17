import { Resvg } from '@resvg/resvg-js';
import { readFile, writeFile } from 'node:fs/promises';

export interface RasterizedSize {
  width: number;
  height: number;
}

export async function rasterizeSvgToPng(
  svgPath: string,
  targetWidthPx: number,
  outputPngPath: string,
): Promise<RasterizedSize> {
  const svgContent = await readFile(svgPath, 'utf-8');
  const resvg = new Resvg(svgContent, {
    fitTo: { mode: 'width', value: targetWidthPx },
  });
  const rendered = resvg.render();
  await writeFile(outputPngPath, rendered.asPng());
  return { width: rendered.width, height: rendered.height };
}
