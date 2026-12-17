import { IsNotEmpty, IsString } from 'class-validator';

export class ConfirmarRequestDto {
  @IsString()
  @IsNotEmpty()
  token: string;
}
