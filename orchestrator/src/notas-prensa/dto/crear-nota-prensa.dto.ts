import { Transform } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsISO8601,
  Matches,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';
import { CON_ZONA_HORARIA, MENSAJE_SIN_ZONA_HORARIA } from '../../programacion/dto/programar.dto';

export class CrearNotaPrensaDto {
  @IsString()
  @IsNotEmpty()
  titulo: string;

  @IsString()
  @IsNotEmpty()
  cuerpo: string;

  @IsString()
  @IsNotEmpty()
  categoria_slug: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  extracto?: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  @Transform(({ value }) =>
    typeof value === 'string' ? JSON.parse(value) : value,
  )
  paginas_ids: string[];

  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  destacar_portada?: boolean;

  @IsOptional()
  @Transform(({ value }) => (value === '' || value == null ? undefined : Number(value)))
  @IsInt()
  @Min(1)
  posicion_portada?: number;

  // Programación opcional (multipart). Los dos o ninguno — ver ventanaDeCampos.
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(CON_ZONA_HORARIA, { message: MENSAJE_SIN_ZONA_HORARIA })
  programar_inicio?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(CON_ZONA_HORARIA, { message: MENSAJE_SIN_ZONA_HORARIA })
  programar_fin?: string;
}
