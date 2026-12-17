import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class ActualizarColumnistaDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  nombre?: string;

  @IsOptional()
  @IsString()
  cargo?: string;

  @IsOptional()
  @IsString()
  bio?: string;
}
