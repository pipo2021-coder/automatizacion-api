import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { ActualizarIndicadoresDto } from './actualizar-indicadores.dto';

describe('ActualizarIndicadoresDto', () => {
  it('pasa sin errores cuando todos los campos son válidos', async () => {
    const dto = plainToInstance(ActualizarIndicadoresDto, {
      dolar_oficial: 'Bs 12,00',
      ufv: '2,70',
      clima_por_region: { 'La Paz': 'Soleado, 18°C' },
    });

    expect(await validate(dto)).toHaveLength(0);
  });

  it('pasa sin errores cuando no se manda ningún campo (todos opcionales)', async () => {
    const dto = plainToInstance(ActualizarIndicadoresDto, {});

    expect(await validate(dto)).toHaveLength(0);
  });

  it('rechaza clima_por_region con un valor que no es string', async () => {
    const dto = plainToInstance(ActualizarIndicadoresDto, {
      clima_por_region: { 'La Paz': 18 },
    });

    const errores = await validate(dto);
    expect(errores).toHaveLength(1);
    expect(errores[0].property).toBe('clima_por_region');
  });

  it('rechaza clima_por_region que no es un objeto (array)', async () => {
    const dto = plainToInstance(ActualizarIndicadoresDto, {
      clima_por_region: ['La Paz'],
    });

    const errores = await validate(dto);
    expect(errores).toHaveLength(1);
    expect(errores[0].property).toBe('clima_por_region');
  });
});
