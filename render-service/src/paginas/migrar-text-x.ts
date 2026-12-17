import 'dotenv/config';
import mongoose from 'mongoose';
import { TEXT_X_DEFAULT_PX } from './linea-grafica-geometry';
import { Pagina, PaginaSchema } from './paginas.schema';

async function migrar() {
  const mongoUrl = process.env.MONGO_URL;
  if (!mongoUrl) {
    throw new Error('MONGO_URL no está definida');
  }

  await mongoose.connect(mongoUrl);
  const PaginaModel = mongoose.model(Pagina.name, PaginaSchema);

  const paginas = await PaginaModel.find({
    'overlay_formats.0': { $exists: true },
  });

  let formatosActualizados = 0;
  for (const pagina of paginas) {
    let cambio = false;
    for (const formato of pagina.overlay_formats) {
      const nuevoTextX = TEXT_X_DEFAULT_PX[formato.aspect_ratio];
      // TEXT_X_DEFAULT_PX no tiene entrada para los buckets ventana_* — su
      // posicionamiento sale de la calibración del diseñador, nunca de este
      // default heurístico. undefined acá significa "saltar este formato",
      // no "borrar text_x".
      if (nuevoTextX !== undefined && formato.text_x !== nuevoTextX) {
        formato.text_x = nuevoTextX;
        cambio = true;
        formatosActualizados++;
      }
    }
    if (cambio) {
      pagina.markModified('overlay_formats');
      await pagina.save();
    }
  }

  console.log(
    `Migración OK: ${formatosActualizados} formato(s) actualizado(s) en ${paginas.length} página(s) revisada(s).`,
  );
  await mongoose.disconnect();
}

migrar().catch((err) => {
  console.error('Migración falló:', err);
  process.exit(1);
});
