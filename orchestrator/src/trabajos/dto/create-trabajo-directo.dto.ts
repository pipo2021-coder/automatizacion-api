import { Transform } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsNotEmpty,
  IsObject,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';
import {
  CON_ZONA_HORARIA,
  MENSAJE_SIN_ZONA_HORARIA,
} from '../../programacion/dto/programar.dto';

const parseSiEsString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? JSON.parse(value) : value;

export class CreateTrabajoDirectoDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  @Transform(parseSiEsString)
  paginasIds: string[];

  @IsString()
  @IsNotEmpty()
  captionCompartido: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  @Transform(parseSiEsString)
  hashtagsCompartidos: string[];

  @IsOptional()
  @IsObject()
  @Transform(parseSiEsString)
  overridesPorPagina?: Record<string, { caption?: string; hashtags?: string[] }>;

  // Programación opcional: los dos o ninguno (ver ventanaDeCampos). Con
  // ellos, los destinos nacen 'programado' dentro de la ventana.
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(CON_ZONA_HORARIA, { message: MENSAJE_SIN_ZONA_HORARIA })
  programar_inicio?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(CON_ZONA_HORARIA, { message: MENSAJE_SIN_ZONA_HORARIA })
  programar_fin?: string;
}
