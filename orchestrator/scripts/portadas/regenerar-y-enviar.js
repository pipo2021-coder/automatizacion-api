// Rearma las portadas de una fecha y —solo si se lo pide— las manda al grupo.
//
// Existe porque `regenerar.js` arma pero no despacha, y `reenviar-portadas.js`
// despacha pero con la fecha fija en el código y armando su propio caption. Acá
// las dos fases van juntas y el envío pasa por `EnvioService.despachar`, que es
// el MISMO camino que usa el cron: sin caption y marcando `enviada` como
// corresponde. Duplicar el envío a mano fue lo que dejó un caption viviendo en
// un script después de que se lo sacó del servicio.
//
// Levanta SOLO PortadasModule con su conexión a Mongo: nada de AppModule, que
// arranca los workers de BullMQ y le roba jobs al worker real (pasó el
// 2026-08-04). Ver scripts/portadas/README.md.
//
//   node /app/scripts/portadas/regenerar-y-enviar.js 2026-08-30                 # rearma, no manda
//   node /app/scripts/portadas/regenerar-y-enviar.js 2026-08-30 --solo-enviar   # manda lo ya armado
//   node /app/scripts/portadas/regenerar-y-enviar.js 2026-08-30 --enviar        # las dos cosas
//
// Sin `--enviar` solo rearma y deja las portadas en `generada`: sirve para
// mirar los JPG en disco antes de que los vea el grupo. Después se manda eso
// mismo con `--solo-enviar`, sin volver a armar nada.
const fs = require('fs');
const { NestFactory } = require('/app/node_modules/@nestjs/core');
const { Module } = require('/app/node_modules/@nestjs/common');
const { ConfigModule } = require('/app/node_modules/@nestjs/config');
const { MongooseModule, getModelToken } = require('/app/node_modules/@nestjs/mongoose');
const { ScheduleModule } = require('/app/node_modules/@nestjs/schedule');
const { PortadasModule } = require('/app/dist/portadas/portadas.module');
const { EnvioService } = require('/app/dist/portadas/envio.service');
const { PortadaConfig } = require('/app/dist/portadas/portada-config.schema');
const { Portada } = require('/app/dist/portadas/portada.schema');

const args = process.argv.slice(2);
const FECHA = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
const ENVIAR = args.includes('--enviar');
// Mandar lo que YA está armado, sin rearmar: es la segunda mitad del flujo
// "miro los JPG primero y después los mando". Sin esto, mirar y después mandar
// obligaba a correr el script dos veces y quemaba dos números de edición por
// medio.
const SOLO_ENVIAR = args.includes('--solo-enviar');
const IGUAL = args.includes('--igual');

// Versión del ajustador desde la que los textos dejan de salir cortados a mitad
// de idea. Ver VERSION_AJUSTE en ajustador-ia.service.ts.
const VERSION_MINIMA = 8;

if (!FECHA) {
  console.log('Falta la fecha: regenerar-y-enviar.js YYYY-MM-DD [--enviar]');
  process.exit(1);
}

// El 2026-08-30 se pidió "volvé a generar y mandá" con el arreglo de los textos
// cortados todavía sin deployar. Regenerar ahí no habría cambiado NADA: con el
// VERSION_AJUSTE viejo el presupuesto_hash es el mismo, así que el ajustador
// devuelve los mismos textos cacheados y salen portadas idénticas — gastando un
// número de edición por medio. Este guard existe para que eso no se repita.
function versionDelBuild() {
  try {
    const js = fs.readFileSync('/app/dist/portadas/ajustador-ia.service.js', 'utf8');
    const m = js.match(/VERSION_AJUSTE\s*=\s*(\d+)/);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

class Raiz {}
Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    MongooseModule.forRoot(process.env.MONGO_URL),
    ScheduleModule.forRoot(),
    PortadasModule,
  ],
})(Raiz);

(async () => {
  const version = versionDelBuild();
  console.log(`build en el contenedor: VERSION_AJUSTE = ${version ?? '?'}`);
  if (version !== null && version < VERSION_MINIMA && !IGUAL) {
    // El arreglo de los textos cortados y la salida sin caption viajan en el
    // MISMO deploy, así que un build viejo arruina las dos mitades del flujo.
    console.log(
      `\nABORTA: este build es anterior al arreglo de los textos cortados ` +
        `(necesita >= ${VERSION_MINIMA}).` +
        (SOLO_ENVIAR
          ? ` Con este código las imágenes salen CON caption, que es justo lo que` +
            ` impide que el grupo las reenvíe como un bloque.`
          : ` Rearmar acá devuelve los mismos textos cacheados —el presupuesto_hash` +
            ` no cambió— y quema un número de edición por medio.`) +
        ` Deployá primero, o pasá --igual si de verdad querés seguir con este código.`,
    );
    process.exit(1);
  }

  const app = await NestFactory.createApplicationContext(Raiz, { logger: ['error'] });
  const envio = app.get(EnvioService);
  const configModel = app.get(getModelToken(PortadaConfig.name));
  const configs = await configModel.find({ activa: true }).exec();

  if (!SOLO_ENVIAR) await rearmarTodas(envio, configs);

  if (!ENVIAR && !SOLO_ENVIAR) {
    console.log('\nSin --enviar: quedan en `generada`, no se mandó nada al grupo.');
    console.log(`Para mandarlas: --solo-enviar (no las vuelve a armar).`);
    await app.close();
    process.exit(0);
  }

  await despacharTodas(envio, app);
  await app.close();
  process.exit(0);
})().catch((e) => {
  console.log('FALLO', (e.message || String(e)).slice(0, 200));
  process.exit(1);
});

async function rearmarTodas(envio, configs) {
  console.log(`\nFASE 1 — rearmando ${configs.length} portadas del ${FECHA}`);
  console.log('(cada rearmado consume un número de edición)\n');

  let listas = 0;
  for (const config of configs) {
    const paginaId = String(config.pagina_id);
    const inicio = Date.now();
    try {
      const r = await envio.generar(paginaId, {
        disparo: 'manual',
        forzar: true,
        fechaObjetivo: FECHA,
        // Explícita: el borrador pertenece a la EDICIÓN que se está rearmando.
        // Sin esto, `enPreparacion` devolvería la edición SIGUIENTE cuando la de
        // esta fecha ya salió, y se rearmaría con un tablero vacío.
        fechaBorrador: FECHA,
      });
      const seg = Math.round((Date.now() - inicio) / 1000);
      console.log(`  ${r.estado} · ${r.nombre_pagina} · ed${r.numero_edicion ?? '-'} · ${seg}s`);
      if (r.estado === 'generada') listas++;
    } catch (e) {
      console.log(`  ERROR · ${paginaId} · ${(e.message || e).slice(0, 90)}`);
    }
  }
  console.log(`\nlistas: ${listas}/${configs.length}`);
}

// FASE 2 aparte, igual que el cron: las portadas salen una atrás de otra para
// que en el chat queden como un bloque que se pueda reenviar junto. Nada de
// esperas entre medio.
//
// Lee de la base y no de lo que devolvió la fase 1, por dos motivos: así
// `--solo-enviar` funciona sin rearmar, y una fase 1 que falló a la mitad no
// deja afuera las portadas que sí quedaron listas de una corrida anterior.
async function despacharTodas(envio, app) {
  const portadaModel = app.get(getModelToken(Portada.name));
  const pendientes = await portadaModel
    .find({ fecha: FECHA, estado: 'generada', jpg_path: { $exists: true } })
    .exec();
  // Orden estable: `jpg_path` es `<fecha>-<slug>-ed<n>.jpg`, así que ordenar
  // por ahí deja el bloque alfabético por medio y siempre igual.
  pendientes.sort((a, b) => String(a.jpg_path).localeCompare(String(b.jpg_path)));

  console.log(`\nFASE 2 — despachando ${pendientes.length} al grupo\n`);
  let enviadas = 0;
  for (const portada of pendientes) {
    try {
      const r = await envio.despachar(String(portada._id));
      if (r.estado === 'enviada') enviadas++;
      console.log(`  ${r.estado} · ${r.nombre_pagina}${r.motivo ? ` · ${r.motivo}` : ''}`);
    } catch (e) {
      console.log(`  ERROR · ${portada._id} · ${(e.message || e).slice(0, 90)}`);
    }
  }
  console.log(`\nenviadas: ${enviadas}/${pendientes.length}`);
}
