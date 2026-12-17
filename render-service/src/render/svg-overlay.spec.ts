import { access, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { rasterizeSvgToPng } from './svg-overlay';

const FIXTURES_DIR = join(__dirname, 'test-fixtures');
const outputPath = join('/tmp', `svg-overlay-spec-${Date.now()}.png`);

describe('rasterizeSvgToPng', () => {
  afterEach(async () => {
    await unlink(outputPath).catch(() => undefined);
  });

  it('rasterizes a 2.5:1 SVG to the target width, preserving aspect ratio', async () => {
    const result = await rasterizeSvgToPng(
      join(FIXTURES_DIR, 'simple-franja.svg'),
      200,
      outputPath,
    );

    expect(result.width).toBe(200);
    expect(result.height).toBe(80);
    await expect(access(outputPath)).resolves.toBeUndefined();
  });

  it('rasterizes a 1:1 SVG to a square PNG at the target width', async () => {
    const result = await rasterizeSvgToPng(
      join(FIXTURES_DIR, 'simple-logo.svg'),
      50,
      outputPath,
    );

    expect(result.width).toBe(50);
    expect(result.height).toBe(50);
  });
});
