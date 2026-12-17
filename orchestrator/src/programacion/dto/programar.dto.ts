import { IsISO8601, Matches } from 'class-validator';

// IsISO8601 strict acepta `2026-09-22T18:00` sin zona, que el servidor
// interpreta en la zona del contenedor. Una fecha de programación tiene que
// traer Z o ±hh:mm. Se reusa en los DTOs de crear nota y columna.
export const CON_ZONA_HORARIA = /(Z|[+-]\d{2}:\d{2})$/;
export const MENSAJE_SIN_ZONA_HORARIA = 'La fecha tiene que incluir zona horaria (Z o ±hh:mm)';

export class ProgramarVentanaDto {
  @IsISO8601({ strict: true })
  @Matches(CON_ZONA_HORARIA, { message: MENSAJE_SIN_ZONA_HORARIA })
  inicio: string;

  @IsISO8601({ strict: true })
  @Matches(CON_ZONA_HORARIA, { message: MENSAJE_SIN_ZONA_HORARIA })
  fin: string;
}

export class ProgramarFechaDto {
  @IsISO8601({ strict: true })
  @Matches(CON_ZONA_HORARIA, { message: MENSAJE_SIN_ZONA_HORARIA })
  fecha: string;
}
