import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JwtPayload } from '../auth/jwt.strategy';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ActualizarEstadoRequestDto } from './dto/actualizar-estado-request.dto';
import { ActualizarPermisosRequestDto } from './dto/actualizar-permisos-request.dto';
import { UsuarioDocument, UsuarioPermiso, UsuarioRol } from './usuario.schema';
import { UsuariosService } from './usuarios.service';

// Nunca devolver el documento de Mongoose tal cual — trae password_hash y
// los 3 tokens (confirmación, aprobación, reset de password), cualquiera
// de los cuales alcanza para tomar control de una cuenta si se filtra.
export interface UsuarioPublico {
  id: string;
  email: string;
  rol: UsuarioRol;
  email_confirmado: boolean;
  aprobado: boolean;
  activo: boolean;
  permisos: UsuarioPermiso[];
  createdAt?: Date;
}

function aPublico(usuario: UsuarioDocument): UsuarioPublico {
  return {
    id: usuario.id as string,
    email: usuario.email,
    rol: usuario.rol,
    email_confirmado: usuario.email_confirmado,
    aprobado: usuario.aprobado,
    activo: usuario.activo,
    permisos: usuario.permisos ?? [],
    createdAt: (usuario as unknown as { createdAt?: Date }).createdAt,
  };
}

@Controller('usuarios')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class UsuariosController {
  constructor(private readonly usuariosService: UsuariosService) {}

  @Get()
  async listar(): Promise<UsuarioPublico[]> {
    const usuarios = await this.usuariosService.listarTodos();
    return usuarios.map(aPublico);
  }

  @Patch(':id/aprobar')
  async aprobar(@Param('id') id: string): Promise<UsuarioPublico> {
    const usuario = await this.usuariosService.findById(id);
    if (!usuario) {
      throw new NotFoundException(`Usuario ${id} no encontrado`);
    }

    usuario.aprobado = true;
    usuario.token_aprobacion = undefined;
    const guardado = await this.usuariosService.guardar(usuario);
    return aPublico(guardado);
  }

  @Patch(':id/estado')
  async actualizarEstado(
    @Param('id') id: string,
    @Body() dto: ActualizarEstadoRequestDto,
    @Req() req: { user: JwtPayload },
  ): Promise<UsuarioPublico> {
    // Sin esto, un admin podría desactivarse a sí mismo y quedar sin forma
    // de revertirlo (nadie puede volver a activarlo si era el único admin).
    if (!dto.activo && id === req.user.sub) {
      throw new ForbiddenException('No podés desactivar tu propia cuenta.');
    }

    const usuario = await this.usuariosService.findById(id);
    if (!usuario) {
      throw new NotFoundException(`Usuario ${id} no encontrado`);
    }

    usuario.activo = dto.activo;
    const guardado = await this.usuariosService.guardar(usuario);
    return aPublico(guardado);
  }

  @Patch(':id/permisos')
  async actualizarPermisos(
    @Param('id') id: string,
    @Body() dto: ActualizarPermisosRequestDto,
  ): Promise<UsuarioPublico> {
    const usuario = await this.usuariosService.findById(id);
    if (!usuario) {
      throw new NotFoundException(`Usuario ${id} no encontrado`);
    }

    // Reemplaza el array completo (no add/remove incremental); dedupe acá
    // para que el DTO pueda aceptar duplicados sin ensuciar la base.
    usuario.permisos = [...new Set(dto.permisos)];
    const guardado = await this.usuariosService.guardar(usuario);
    return aPublico(guardado);
  }
}
