import { readSvgDimensions } from './svg-dimensions';

describe('readSvgDimensions', () => {
  it('reads width and height from a standard viewBox="0 0 W H" attribute', () => {
    const svg = '<svg viewBox="0 0 1080 1920"><rect/></svg>';
    expect(readSvgDimensions(svg)).toEqual({ width: 1080, height: 1920 });
  });

  it('rounds fractional viewBox dimensions', () => {
    const svg = '<svg viewBox="0 0 1000.5 999.4"><rect/></svg>';
    expect(readSvgDimensions(svg)).toEqual({ width: 1001, height: 999 });
  });

  it('throws a clear error when there is no viewBox attribute', () => {
    const svg = '<svg width="1080" height="1920"><rect/></svg>';
    expect(() => readSvgDimensions(svg)).toThrow(/viewBox/);
  });
});
