import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthService, LoginResult, MensajeResult } from './auth.service';
import { ConfirmarRequestDto } from './dto/confirmar-request.dto';
import { GoogleLoginRequestDto } from './dto/google-login-request.dto';
import { LoginRequestDto } from './dto/login-request.dto';
import { OlvidePasswordRequestDto } from './dto/olvide-password-request.dto';
import { ReenviarConfirmacionRequestDto } from './dto/reenviar-confirmacion-request.dto';
import { RegistroRequestDto } from './dto/registro-request.dto';
import { RestablecerPasswordRequestDto } from './dto/restablecer-password-request.dto';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: LoginRequestDto): Promise<LoginResult> {
    return this.authService.login(dto.email, dto.password);
  }

  @Post('registro')
  async registrar(@Body() dto: RegistroRequestDto): Promise<MensajeResult> {
    return this.authService.registrar(dto.email, dto.password);
  }

  @Post('confirmar')
  @HttpCode(HttpStatus.OK)
  async confirmar(@Body() dto: ConfirmarRequestDto): Promise<MensajeResult> {
    return this.authService.confirmar(dto.token);
  }

  @Post('reenviar-confirmacion')
  @HttpCode(HttpStatus.OK)
  async reenviarConfirmacion(
    @Body() dto: ReenviarConfirmacionRequestDto,
  ): Promise<MensajeResult> {
    return this.authService.reenviarConfirmacion(dto.email);
  }

  @Post('olvide-password')
  @HttpCode(HttpStatus.OK)
  async olvidePassword(
    @Body() dto: OlvidePasswordRequestDto,
  ): Promise<MensajeResult> {
    return this.authService.olvidePassword(dto.email);
  }

  @Post('restablecer-password')
  @HttpCode(HttpStatus.OK)
  async restablecerPassword(
    @Body() dto: RestablecerPasswordRequestDto,
  ): Promise<MensajeResult> {
    return this.authService.restablecerPassword(dto.token, dto.password);
  }

  @Post('google')
  @HttpCode(HttpStatus.OK)
  async loginConGoogle(
    @Body() dto: GoogleLoginRequestDto,
  ): Promise<LoginResult> {
    return this.authService.loginConGoogle(dto.idToken);
  }

  @Get('aprobar')
  async aprobar(
    @Query('token') token: string,
    @Res() res: Response,
  ): Promise<void> {
    try {
      const resultado = await this.authService.aprobar(token);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<html><body><h1>✅ ${resultado.mensaje}</h1></body></html>`);
    } catch {
      res.status(400);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(
        '<html><body><h1>❌ El link de aprobación es inválido o ya fue usado.</h1></body></html>',
      );
    }
  }
}
