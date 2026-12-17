import { Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsMongoId, Matches, ValidateNested } from 'class-validator';

export class PropiedadItemDto {
  @IsMongoId()
  pagina_id: string;

  // Solo dígitos: el error clásico es pegar el measurement id
  // `G-XXXXXXXXXX` del HTML del sitio, que la Data API no acepta. Se rechaza
  // acá con un 400 claro en vez de fallar recién al correr el reporte.
  @Matches(/^\d{6,15}$/, {
    message:
      'property_id debe ser el ID numérico de la propiedad de GA4 (ej. 412345678), no el measurement id G-XXXXXXXXXX',
  })
  property_id: string;
}

export class CargarPropiedadesDto {
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => PropiedadItemDto)
  propiedades: PropiedadItemDto[];
}
