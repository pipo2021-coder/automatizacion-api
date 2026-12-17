import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Usuario, UsuarioDocument } from './usuario.schema';

@Injectable()
export class UsuariosService {
  constructor(
    @InjectModel(Usuario.name)
    private readonly usuarioModel: Model<UsuarioDocument>,
  ) {}

  async findByEmail(email: string): Promise<UsuarioDocument | null> {
    return this.usuarioModel.findOne({ email }).exec();
  }

  async findById(id: string): Promise<UsuarioDocument | null> {
    return this.usuarioModel.findById(id).exec();
  }

  async findByTokenConfirmacion(
    token: string,
  ): Promise<UsuarioDocument | null> {
    return this.usuarioModel.findOne({ token_confirmacion: token }).exec();
  }

  async findByTokenAprobacion(token: string): Promise<UsuarioDocument | null> {
    return this.usuarioModel.findOne({ token_aprobacion: token }).exec();
  }

  async findByTokenResetPassword(
    token: string,
  ): Promise<UsuarioDocument | null> {
    return this.usuarioModel
      .findOne({ token_reset_password: token })
      .exec();
  }

  async findByGoogleId(googleId: string): Promise<UsuarioDocument | null> {
    return this.usuarioModel.findOne({ google_id: googleId }).exec();
  }

  async crear(
    email: string,
    passwordHash: string,
    tokenConfirmacion: string,
    tokenConfirmacionVence: Date,
  ): Promise<UsuarioDocument> {
    return this.usuarioModel.create({
      email,
      password_hash: passwordHash,
      rol: 'regular',
      email_confirmado: false,
      aprobado: false,
      token_confirmacion: tokenConfirmacion,
      token_confirmacion_vence: tokenConfirmacionVence,
    });
  }

  async crearPorGoogle(
    email: string,
    googleId: string,
  ): Promise<UsuarioDocument> {
    return this.usuarioModel.create({
      email,
      rol: 'regular',
      email_confirmado: true,
      aprobado: false,
      google_id: googleId,
    });
  }

  async guardar(usuario: UsuarioDocument): Promise<UsuarioDocument> {
    return usuario.save();
  }

  async listarAdmins(): Promise<UsuarioDocument[]> {
    return this.usuarioModel.find({ rol: 'admin' }).exec();
  }

  async listarTodos(): Promise<UsuarioDocument[]> {
    return this.usuarioModel.find().sort({ createdAt: -1 }).exec();
  }
}
