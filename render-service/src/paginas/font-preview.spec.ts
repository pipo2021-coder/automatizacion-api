import { generateFontPreviewPng } from './font-preview';

describe('generateFontPreviewPng', () => {
  it('renders a real PNG buffer using the given font', async () => {
    const buffer = await generateFontPreviewPng(
      './assets/default/DejaVuSans-Bold.ttf',
      'white',
      './assets',
    );

    expect(buffer.length).toBeGreaterThan(0);
    // firma PNG: 89 50 4E 47
    expect(buffer.subarray(0, 4)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    );
  });
});
