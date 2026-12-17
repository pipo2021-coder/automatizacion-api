import { similitudCoseno } from './coseno';

describe('similitudCoseno', () => {
  it('vectores idénticos → 1', () => {
    expect(similitudCoseno([1, 2, 3], [1, 2, 3])).toBeCloseTo(1);
  });
  it('vectores ortogonales → 0', () => {
    expect(similitudCoseno([1, 0], [0, 1])).toBeCloseTo(0);
  });
  it('vector nulo → 0 (no NaN)', () => {
    expect(similitudCoseno([0, 0], [1, 1])).toBe(0);
  });
  it('largos distintos → error', () => {
    expect(() => similitudCoseno([1], [1, 2])).toThrow();
  });
});
