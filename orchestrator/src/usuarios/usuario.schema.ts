import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type UsuarioRol = 'admin' | 'regular';
export type UsuarioPermiso = 'prensa' | 'render';

export type UsuarioDocument = HydratedDocument<Usuario>;

@Schema({ collection: 'usuarios', timestamps: true })
export class Usuario {
  @Prop({ required: true, unique: true })
  email: string;

  // Opcional: una cuenta creada enteramente vía Google nunca tiene
  // contraseña. login() (por password) rechaza con las mismas
  // credenciales inválidas genéricas si este campo no está seteado.
  @Prop()
  password_hash?: string;

  @Prop({ required: true, enum: ['admin', 'regular'] })
  rol: UsuarioRol;

  @Prop({ required: true, default: false })
  email_confirmado: boolean;

  @Prop()
  token_confirmacion?: string;

  @Prop()
  token_confirmacion_vence?: Date;

  @Prop({ required: true, default: false })
  aprobado: boolean;

  @Prop()
  token_aprobacion?: string;

  @Prop()
  token_reset_password?: string;

  @Prop()
  token_reset_password_vence?: Date;

  // El claim "sub" del ID token de Google — único e inmutable por cuenta
  // de Google. Se usa como llave de vínculo persistente en vez del email,
  // que en teoría podría normalizarse distinto entre logins.
  @Prop({ unique: true, sparse: true })
  google_id?: string;

  // Interruptor general de acceso, independiente de email_confirmado y
  // aprobado — un admin lo apaga para desactivar una cuenta (reversible)
  // o para rechazar un registro pendiente sin necesidad de un tercer
  // estado. login() y loginConGoogle() lo chequean antes que los otros
  // dos gates.
  @Prop({ required: true, default: true })
  activo: boolean;

  // Permisos combinables de módulos: 'prensa' (notas de prensa/WordPress)
  // y 'render' (trabajos/renders + publicación Meta). Un admin ignora
  // este campo (ve todo). Ver docs/superpowers/specs/2026-07-30-*.md.
  @Prop({ type: [String], enum: ['prensa', 'render'], default: [] })
  permisos: UsuarioPermiso[];
}

export const UsuarioSchema = SchemaFactory.createForClass(Usuario);
