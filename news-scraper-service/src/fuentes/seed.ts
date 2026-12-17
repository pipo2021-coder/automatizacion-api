import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AppModule } from '../app.module';
import { Fuente } from './fuente.schema';
import { FUENTES_SEED } from './fuentes-seed.data';

async function seed() {
  const app = await NestFactory.createApplicationContext(AppModule);
  const fuenteModel = app.get<Model<Fuente>>(getModelToken(Fuente.name));
  for (const fuente of FUENTES_SEED) {
    // $setOnInsert: el seed solo crea; nunca pisa ajustes hechos en caliente.
    await fuenteModel.updateOne(
      { nombre: fuente.nombre },
      { $setOnInsert: fuente },
      { upsert: true },
    );
  }
  const total = await fuenteModel.countDocuments();
  console.log(`Seed de fuentes listo — ${total} fuentes en la colección`);
  await app.close();
}

seed();
