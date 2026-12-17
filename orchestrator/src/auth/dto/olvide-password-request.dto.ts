import { IsEmail } from 'class-validator';

export class OlvidePasswordRequestDto {
  @IsEmail()
  email: string;
}
