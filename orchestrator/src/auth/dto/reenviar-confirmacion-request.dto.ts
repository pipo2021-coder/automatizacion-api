import { IsEmail } from 'class-validator';

export class ReenviarConfirmacionRequestDto {
  @IsEmail()
  email: string;
}
