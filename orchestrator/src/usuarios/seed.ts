import 'dotenv/config';
import mongoose from 'mongoose';
import { hashPassword } from '../auth/password';
import { Usuario, UsuarioSchema } from './usuario.schema';

async function seed() {
  const mongoUrl = process.env.MONGO_URL;
  if (!mongoUrl) {
    throw new Error('MONGO_URL no está definida');
  }

  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error('SEED_ADMIN_EMAIL y SEED_ADMIN_PASSWORD son requeridas');
  }

  await mongoose.connect(mongoUrl);
  const UsuarioModel = mongoose.model(Usuario.name, UsuarioSchema);

  await UsuarioModel.deleteMany({ email });
  await UsuarioModel.insertMany([
    {
      email,
      password_hash: await hashPassword(password),
      rol: 'admin',
      email_confirmado: true,
      aprobado: true,
    },
  ]);

  console.log(`Seed OK: usuario admin ${email} insertado.`);
  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error('Seed falló:', err);
  process.exit(1);
});
