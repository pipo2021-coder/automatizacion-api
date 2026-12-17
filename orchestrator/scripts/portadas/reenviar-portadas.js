// Reenvía al grupo las portadas YA generadas de una fecha. No regenera nada:
// lee los JPG archivados en la NAS. Sin Nest, para no levantar workers de cola.
const fs = require('fs');
const { MongoClient } = require('/app/node_modules/mongodb');
const { EvolutionClient } = require('/app/dist/whatsapp/evolution-client');
const { HttpService } = require('/app/node_modules/@nestjs/axios');
const axios = require('/app/node_modules/axios');

const FECHA = '2026-08-04';
const ESPERA_MS = 4000; // el cron las manda espaciadas por su propio ritmo (~70s c/u)
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const config = { get: (k) => process.env[k] };
  const grupo = process.env.PORTADAS_WHATSAPP_DESTINO;
  const whatsapp = new EvolutionClient(new HttpService(axios.default.create()), config);

  const mongo = await MongoClient.connect(process.env.MONGO_URL);
  const db = mongo.db();
  const portadas = await db.collection('portadas')
    .find({ fecha: FECHA, estado: 'enviada', jpg_path: { $exists: true } })
    .toArray();

  const paginas = await db.collection('paginas')
    .find({ _id: { $in: portadas.map((p) => p.pagina_id) } }).project({ nombre: 1 }).toArray();
  const nombre = new Map(paginas.map((p) => [String(p._id), p.nombre]));
  portadas.sort((a, b) => (nombre.get(String(a.pagina_id)) || '').localeCompare(nombre.get(String(b.pagina_id)) || ''));

  console.log(`a reenviar: ${portadas.length} portadas del ${FECHA}`);
  let enviadas = 0, faltantes = 0;
  for (const portada of portadas) {
    const medio = nombre.get(String(portada.pagina_id)) || 'Medio';
    if (!fs.existsSync(portada.jpg_path)) {
      console.log(`  SIN ARCHIVO · ${medio} (${portada.jpg_path})`);
      faltantes++;
      continue;
    }
    const jpg = fs.readFileSync(portada.jpg_path);
    const caption = `📰 *${medio}* — ${FECHA} — Edición Nº ${portada.numero_edicion}`;
    await whatsapp.enviarImagen(grupo, jpg, `${medio}-${FECHA}.jpg`, caption);
    enviadas++;
    console.log(`  ${enviadas}/${portadas.length} · ${medio} (${Math.round(jpg.length / 1024)} KB)`);
    await dormir(ESPERA_MS);
  }
  console.log(`enviadas: ${enviadas}${faltantes ? ` · sin archivo: ${faltantes}` : ''}`);
  await mongo.close();
  process.exit(0);
})().catch((e) => { console.log('ERROR', (e.message || String(e)).slice(0, 300)); process.exit(1); });
