import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { Bolivianismo, BolivianismoSchema } from './bolivianismo.schema';

// Carga/actualiza la colección `bolivianismos` a partir del JSON semilla —
// idempotente por `termino` (upsert), así que correrlo de nuevo después de
// completar el Excel de regiones (docs/... o el que le mandamos al usuario)
// solo actualiza `definicion`/`region`, no duplica filas.
//
// Uso: npm run seed:glosario   (usa MONGO_URL del .env local)
// En producción: docker compose exec orchestrator node dist/textos-ia/seed-glosario.js
async function seed() {
  const mongoUrl = process.env.MONGO_URL;
  if (!mongoUrl) {
    throw new Error('MONGO_URL no está definida');
  }

  const rutaSeed = join(__dirname, 'seed-data', 'bolivianismos.json');
  const entradas = JSON.parse(readFileSync(rutaSeed, 'utf-8')) as Array<{
    termino: string;
    definicion: string;
    region?: string[] | null;
  }>;

  await mongoose.connect(mongoUrl);
  const BolivianismoModel = mongoose.model(Bolivianismo.name, BolivianismoSchema);

  let escritos = 0;
  for (const entrada of entradas) {
    await BolivianismoModel.updateOne(
      { termino: entrada.termino },
      {
        $set: {
          definicion: entrada.definicion,
          region: entrada.region && entrada.region.length > 0 ? entrada.region : undefined,
        },
      },
      { upsert: true },
    );
    escritos++;
  }

  const total = await BolivianismoModel.countDocuments();
  console.log(`Glosario sembrado: ${escritos} términos procesados, ${total} documentos en la colección.`);

  await mongoose.disconnect();
}

seed()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('Falló el seed del glosario:', error);
    process.exit(1);
  });
