import {
  IsObject,
  IsOptional,
  IsString,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  Validate,
} from 'class-validator';

// Valida que clima_por_region sea un mapa región → string (no alcanza con
// @IsObject: un valor numérico/objeto/null por región rompería climaPara()
// silenciosamente más adelante en el flujo de render de portada).
@ValidatorConstraint({ name: 'valoresDeMapaSonString', async: false })
class ValoresDeMapaSonStringConstraint implements ValidatorConstraintInterface {
  validate(valor: unknown): boolean {
    if (valor === undefined) return true;
    if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) return false;
    return Object.values(valor).every((v) => typeof v === 'string');
  }

  defaultMessage(): string {
    return 'clima_por_region debe ser un mapa de región a string';
  }
}

function ValoresDeMapaSonString(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    Validate(ValoresDeMapaSonStringConstraint, validationOptions)(object, propertyName);
  };
}

export class ActualizarIndicadoresDto {
  @IsOptional()
  @IsString()
  dolar_oficial?: string;

  @IsOptional()
  @IsString()
  ufv?: string;

  @IsOptional()
  @IsObject()
  @ValoresDeMapaSonString()
  clima_por_region?: Record<string, string>;
}
