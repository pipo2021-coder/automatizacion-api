import { Transform } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsISO8601,
  Matches,
  IsNotEmpty,
  IsOptional,
  IsString,
} from 'class-validator';
import { CON_ZONA_HORARIA, MENSAJE_SIN_ZONA_HORARIA } from '../../programacion/dto/programar.dto';

export class CrearColumnaDto {
  @IsString()
  @IsNotEmpty()
  columnista_id: string;

  @IsString()
  @IsNotEmpty()
  titulo: string;

  // HTML del editor rico. Se sanitiza en el service, nunca se guarda crudo.
  @IsString()
  @IsNotEmpty()
  cuerpo_html: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  extracto?: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  @Transform(({ value }) => (typeof value === 'string' ? JSON.parse(value) : value))
  paginas_ids: string[];

  // Programación opcional. Los dos o ninguno — ver ventanaDeCampos.
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(CON_ZONA_HORARIA, { message: MENSAJE_SIN_ZONA_HORARIA })
  programar_inicio?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(CON_ZONA_HORARIA, { message: MENSAJE_SIN_ZONA_HORARIA })
  programar_fin?: string;
}
