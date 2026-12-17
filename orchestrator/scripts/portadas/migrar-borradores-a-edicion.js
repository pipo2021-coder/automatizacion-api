// Migración de una sola vez: `portada_borradores.fecha` pasa de ser el DÍA DE
// CURACIÓN a ser la FECHA DE LA EDICIÓN que ese borrador alimenta (día + 1).
//
// Antes, lo curado un día armaba la edición del día siguiente, así que al
// cruzar la medianoche el tablero abría un borrador nuevo y vacío y todo lo
// bloqueado desaparecía de la pantalla (bug real del 2026-08-11). Con el
// borrador indexado por edición, la curación vive hasta que esa edición SALE.
//
// Solo se tocan los borradores de ayer y de hoy: los más viejos ya se
// consumieron y, re-keyeados, apuntarían igual a ediciones pasadas que nadie
// vuelve a leer.
//
// Correr UNA vez, junto con el deploy:
//   node scripts/portadas/migrar-borradores-a-edicion.js          (simulacro)
//   node scripts/portadas/migrar-borradores-a-edicion.js --aplicar
const { MongoClient } = require('/app/node_modules/mongodb');

const APLICAR = process.argv.includes('--aplicar');
const ZONA = 'America/La_Paz';

const fechaEnZona = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(d);
const diaSiguiente = (fecha) =>
  fechaEnZona(new Date(new Date(`${fecha}T12:00:00Z`).getTime() + 86_400_000));

(async () => {
  const mongo = await MongoClient.connect(process.env.MONGO_URL);
  const db = mongo.db();
  const borradores = db.collection('portada_borradores');

  const hoy = fechaEnZona(new Date());
  const ayer = fechaEnZona(new Date(Date.now() - 86_400_000));
  // De atrás para adelante: si se migrara hoy→mañana antes que ayer→hoy, el
  // segundo paso chocaría contra el documento que acaba de crear el primero.
  const enOrden = [hoy, ayer];

  let movidos = 0;
  let fusionados = 0;
  let intactos = 0;

  for (const fecha of enOrden) {
    const destinoFecha = diaSiguiente(fecha);
    for (const origen of await borradores.find({ fecha }).toArray()) {
      const destino = await borradores.findOne({
        pagina_id: origen.pagina_id,
        fecha: destinoFecha,
      });
      const fijados = (origen.slots_fijados || []).length;
      const etiqueta = `${String(origen.pagina_id).slice(-6)} ${fecha}→${destinoFecha} (${fijados} fijados)`;

      if (!destino) {
        console.log(`  mover    · ${etiqueta}`);
        if (APLICAR) await borradores.updateOne({ _id: origen._id }, { $set: { fecha: destinoFecha } });
        movidos++;
        continue;
      }

      // Ya hay borrador en el destino. El único caso real es el que creó el
      // propio bug: un tablero abierto pasada la medianoche dejó un documento
      // vacío del día nuevo. Si tiene curación propia, gana el destino (es la
      // sesión más nueva) y el origen se deja como está.
      if ((destino.slots_fijados || []).length === 0 && fijados > 0) {
        console.log(`  fusionar · ${etiqueta} (el destino estaba vacío)`);
        if (APLICAR) {
          await borradores.updateOne(
            { _id: destino._id },
            { $set: { slots_fijados: origen.slots_fijados } },
          );
          await borradores.deleteOne({ _id: origen._id });
        }
        fusionados++;
        continue;
      }

      console.log(`  intacto  · ${etiqueta} (el destino ya tiene curación propia)`);
      intactos++;
    }
  }

  console.log(
    `${APLICAR ? 'aplicado' : 'SIMULACRO (sin --aplicar no se escribe nada)'}: ` +
      `${movidos} movidos, ${fusionados} fusionados, ${intactos} intactos`,
  );
  await mongo.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
