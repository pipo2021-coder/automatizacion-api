import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CrearNotaPrensaDto } from '../../notas-prensa/dto/crear-nota-prensa.dto';
import { CrearColumnaDto } from '../../opinion/dto/crear-columna.dto';
import { CreateTrabajoDirectoDto } from '../../trabajos/dto/create-trabajo-directo.dto';
import { CreateTrabajoDirectoDesdeUrlDto } from '../../trabajos/dto/create-trabajo-directo-desde-url.dto';
import { ProgramarFechaDto, ProgramarVentanaDto } from './programar.dto';

// Errores de UNA propiedad: los DTOs de crear tienen otros campos requeridos
// que acá no importan.
async function erroresDe(clase: new () => object, plano: object, propiedad: string) {
  const errores = await validate(plainToInstance(clase, plano));
  return errores.filter((e) => e.property === propiedad);
}

describe('fechas de programación: exigen zona horaria', () => {
  const SIN_ZONA = '2026-09-22T18:00';
  const SIN_ZONA_CON_SEGUNDOS = '2026-09-22T18:00:00';
  const CON_OFFSET = '2026-09-22T18:00:00-04:00';
  const CON_Z = '2026-09-22T22:00:00Z';

  const casos: Array<[string, new () => object, string[]]> = [
    ['ProgramarVentanaDto', ProgramarVentanaDto, ['inicio', 'fin']],
    ['ProgramarFechaDto', ProgramarFechaDto, ['fecha']],
    ['CrearNotaPrensaDto', CrearNotaPrensaDto, ['programar_inicio', 'programar_fin']],
    ['CrearColumnaDto', CrearColumnaDto, ['programar_inicio', 'programar_fin']],
    ['CreateTrabajoDirectoDto', CreateTrabajoDirectoDto, ['programar_inicio', 'programar_fin']],
    [
      'CreateTrabajoDirectoDesdeUrlDto',
      CreateTrabajoDirectoDesdeUrlDto,
      ['programar_inicio', 'programar_fin'],
    ],
  ];

  describe.each(casos)('%s', (_nombre, clase, campos) => {
    it.each(campos)('%s sin offset es un error con mensaje claro', async (campo) => {
      for (const valor of [SIN_ZONA, SIN_ZONA_CON_SEGUNDOS]) {
        const errores = await erroresDe(clase, { [campo]: valor }, campo);
        expect(errores).toHaveLength(1);
        expect(Object.values(errores[0].constraints ?? {})).toContain(
          'La fecha tiene que incluir zona horaria (Z o ±hh:mm)',
        );
      }
    });

    it.each(campos)('%s con -04:00 o Z es válido', async (campo) => {
      for (const valor of [CON_OFFSET, CON_Z]) {
        expect(await erroresDe(clase, { [campo]: valor }, campo)).toEqual([]);
      }
    });
  });
});
