import { IsEmail, MinLength } from 'class-validator';

export class RegistroRequestDto {
  @IsEmail()
  email: string;

  @MinLength(8)
  password: string;
}
