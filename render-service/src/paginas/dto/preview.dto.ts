import { IsOptional, IsString } from 'class-validator';

// Body de POST /paginas/:id/linea-grafica/:formato/preview — los tres campos
// son opcionales a propósito: el admin puede pedir un preview solo para ver
// la línea gráfica en blanco, con la muestra por defecto (ver
// PreviewController.TITULAR_DEFAULT), antes de haber escrito nada.
export class PreviewDto {
  @IsOptional()
  @IsString()
  titular?: string;

  @IsOptional()
  @IsString()
  bajada?: string;

  @IsOptional()
  @IsString()
  categoria?: string;
}
