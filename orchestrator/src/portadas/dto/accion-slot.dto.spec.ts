import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { AccionSlotDto } from './accion-slot.dto';

describe('AccionSlotDto', () => {
  it('fijar válido: posicion + nota_prensa_id', async () => {
    const dto = plainToInstance(AccionSlotDto, {
      accion: 'fijar',
      posicion: 1,
      nota_prensa_id: '507f1f77bcf86cd799439011',
    });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('fijar sin nota_prensa_id falla', async () => {
    const dto = plainToInstance(AccionSlotDto, { accion: 'fijar', posicion: 1 });
    const errores = await validate(dto);
    expect(errores.some((e) => e.property === 'nota_prensa_id')).toBe(true);
  });

  it('mover válido: posicion_origen + posicion_destino, sin posicion', async () => {
    const dto = plainToInstance(AccionSlotDto, {
      accion: 'mover',
      posicion_origen: 1,
      posicion_destino: 2,
    });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('mover sin posicion_destino falla', async () => {
    const dto = plainToInstance(AccionSlotDto, { accion: 'mover', posicion_origen: 1 });
    const errores = await validate(dto);
    expect(errores.some((e) => e.property === 'posicion_destino')).toBe(true);
  });

  it('liberar válido: solo posicion', async () => {
    const dto = plainToInstance(AccionSlotDto, { accion: 'liberar', posicion: 3 });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('accion inválida falla', async () => {
    const dto = plainToInstance(AccionSlotDto, { accion: 'borrar', posicion: 1 });
    const errores = await validate(dto);
    expect(errores.some((e) => e.property === 'accion')).toBe(true);
  });
});
