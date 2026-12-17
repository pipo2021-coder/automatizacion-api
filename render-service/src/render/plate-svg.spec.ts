import { buildPlateSvg } from './plate-svg';

describe('buildPlateSvg', () => {
  it('builds a plain rectangle when radio is 0 and cola is absent', () => {
    const plate = buildPlateSvg({
      width: 200,
      height: 50,
      radio: 0,
      color: '#111111',
      alfa: 255,
    });

    expect(plate.width).toBe(200);
    expect(plate.height).toBe(50);
    expect(plate.svg).toContain('rx="0"');
    expect(plate.svg).toContain('fill="#111111"');
    expect(plate.svg).toContain('fill-opacity="1.000"');
    expect(plate.svg).not.toContain('polygon');
  });

  it('builds a rounded pill when radio equals half the height', () => {
    const plate = buildPlateSvg({
      width: 200,
      height: 50,
      radio: 25,
      color: '#22D3A5',
      alfa: 153,
    });

    expect(plate.svg).toContain('rx="25"');
    expect(plate.svg).toContain('fill-opacity="0.600"');
  });

  it('grows the total height to fit the tail, without moving the main rect', () => {
    const withoutCola = buildPlateSvg({
      width: 200,
      height: 50,
      radio: 25,
      color: '#22D3A5',
      alfa: 255,
    });
    const withCola = buildPlateSvg({
      width: 200,
      height: 50,
      radio: 25,
      color: '#22D3A5',
      alfa: 255,
      cola: true,
    });

    expect(withoutCola.height).toBe(50);
    expect(withCola.height).toBe(70); // 50 + round(50*0.4)
    expect(withCola.svg).toContain('<rect width="200" height="50"');
    expect(withCola.svg).toContain('polygon');
  });

  it('positions the tail near the left edge, pointing down and further left', () => {
    const plate = buildPlateSvg({
      width: 200,
      height: 50,
      radio: 25,
      color: '#000000',
      alfa: 255,
      cola: true,
    });

    // x1=round(200*0.15)=30, x2=30+round(50*0.3)=45, tipX=30-round(50*0.15)=22
    expect(plate.svg).toContain('points="30,50 45,50 22,70"');
  });
});
