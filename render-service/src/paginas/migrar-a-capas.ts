import 'dotenv/config';
import mongoose from 'mongoose';
import { sincronizarCapasDeFormatos } from './capas-desde-formato';
import { existsSync } from 'node:fs';
import { Pagina, PaginaSchema } from './paginas.schema';

const DRY_RUN = process.env.DRY_RUN === '1';

// ---- Runner: el único punto de este archivo que toca Mongo ----

async function main(): Promise<void> {
  const url = process.env.MONGO_URL;
  if (!url) throw new Error('Falta MONGO_URL');
  await mongoose.connect(url);
  const Model = mongoose.model(Pagina.name, PaginaSchema);

  const paginas = await Model.find({ 'overlay_formats.0': { $exists: true } });
  let formatosMigrados = 0;
  let paginasConError = 0;
  let paginaIdParaSmoke: string | undefined;

  for (const pagina of paginas) {
    // Todo-o-nada por página, y explícito en la salida: si un solo formato
    // no valida, NINGUNO de sus hermanos se escribe. Es a propósito —
    // media página migrada deja unos formatos renderizando y otros con 400,
    // que es más difícil de diagnosticar que una página entera sin migrar—
    // pero el conteo tiene que decirlo con todas las letras, porque "6 de 7
    // formatos buenos ⇒ 0 migrados" no es lo que espera quien lee un ✗
    // suelto en medio de 49 ✓.
    const { errores, escritos, candidatos } = sincronizarCapasDeFormatos(
      pagina.overlay_formats,
      pagina.font_path,
      pagina.font_color,
      {
        existeArchivo: (ruta) => existsSync(ruta),
        // Idempotente: un formato ya migrado no se vuelve a tocar.
        omitir: (formato) => Boolean(formato.capas && formato.capas.length > 0),
      },
    );

    if (errores.length > 0) {
      paginasConError += 1;
      console.error(
        `✗ ${pagina.nombre}: 0 de ${candidatos} formatos migrados — la página NO se guardó\n   ${errores.join('\n   ')}`,
      );
      continue;
    }

    formatosMigrados += escritos;
    const cambio = escritos > 0;

    if (cambio) {
      // `capas` es Mixed dentro de un subdocumento de un array — Mongoose
      // no detecta la mutación de un array de Mixed anidado por su cuenta
      // (a diferencia de un Prop tipado). Sin este markModified, save()
      // puede no persistir nada y el runner igual reporta éxito: el peor
      // failure mode posible acá, porque las 49 páginas reales dependen de
      // que esto haya escrito de verdad para la comparación SSIM de las
      // tareas siguientes.
      pagina.markModified('overlay_formats');
      if (!DRY_RUN) {
        await pagina.save();
        if (!paginaIdParaSmoke) paginaIdParaSmoke = pagina.id;
      }
    }

    console.log(
      `✓ ${pagina.nombre} (${pagina.overlay_formats.length} formatos)`,
    );
  }

  console.log(
    `\n${formatosMigrados} formatos migrados, ${paginasConError} páginas con error${DRY_RUN ? ' (DRY_RUN, nada guardado)' : ''}`,
  );

  // Smoke check: la mutación de un array de Mixed es justo el caso en el
  // que "guardó sin error" y "guardó sin escribir nada" se ven idénticos
  // desde acá arriba. Se re-lee UNA página migrada directo de Mongo (no del
  // documento en memoria, que igual reflejaría el cambio aunque save() no
  // hubiera persistido nada) y se confirma que sus capas volvieron con
  // contenido real.
  if (!DRY_RUN && paginaIdParaSmoke) {
    const relectura = await Model.findById(paginaIdParaSmoke);
    const primerFormatoConCapas = relectura?.overlay_formats.find(
      (f) => f.capas && f.capas.length > 0,
    );
    const largo = primerFormatoConCapas?.capas?.length ?? 0;
    if (largo === 0) {
      console.error(
        `✗ SMOKE CHECK FALLÓ: releído ${relectura?.nombre ?? paginaIdParaSmoke} de Mongo y ningún formato tiene capas guardadas. La migración reportó éxito pero no escribió nada — no confiar en el resultado de arriba.`,
      );
      await mongoose.disconnect();
      process.exit(1);
    }
    console.log(
      `Smoke check OK: releído ${relectura?.nombre} de Mongo, capas[${largo}] confirmadas.`,
    );
  }

  await mongoose.disconnect();

  // Salida distinta de 0 si quedó UNA sola página sin migrar. La seguridad
  // de haber borrado el camino legacy descansa entera sobre esta migración:
  // el operador ve 49 líneas de ✓, tres ✗ perdidos en el medio, y el
  // runbook (CLAUDE.md §7) le dice "correr migrate:capas antes de subir la
  // imagen" — que con exit 0 lee como cumplido. Esas páginas responden 400
  // en cada render después del deploy.
  if (paginasConError > 0) {
    process.exit(1);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Migración falló:', err);
    process.exit(1);
  });
}
