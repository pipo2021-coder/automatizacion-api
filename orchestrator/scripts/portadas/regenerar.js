// Regenera las portadas de una fecha con el código actual, para comparar.
// Levanta SOLO PortadasModule con su conexión a Mongo: nada de AppModule, que
// arranca los workers de BullMQ y le roba jobs al worker real (pasó el
// 2026-08-04).
const { NestFactory } = require('/app/node_modules/@nestjs/core');
const { Module } = require('/app/node_modules/@nestjs/common');
const { ConfigModule } = require('/app/node_modules/@nestjs/config');
const { MongooseModule } = require('/app/node_modules/@nestjs/mongoose');
const { ScheduleModule } = require('/app/node_modules/@nestjs/schedule');
const { PortadasModule } = require('/app/dist/portadas/portadas.module');
const { EnvioService } = require('/app/dist/portadas/envio.service');
const { getModelToken } = require('/app/node_modules/@nestjs/mongoose');
const { PortadaConfig } = require('/app/dist/portadas/portada-config.schema');

const FECHA = process.argv[2] || '2026-08-04';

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
  const app = await NestFactory.createApplicationContext(Raiz, { logger: ['error'] });
  const envio = app.get(EnvioService);
  const configModel = app.get(getModelToken(PortadaConfig.name));
  const configs = await configModel.find({ activa: true }).exec();
  console.log(`regenerando ${configs.length} portadas para el ${FECHA}`);

  let ok = 0;
  for (const config of configs) {
    const inicio = Date.now();
    try {
      const r = await envio.generar(String(config.pagina_id), {
        disparo: 'manual',
        forzar: true,
        fechaObjetivo: FECHA,
      });
      const seg = Math.round((Date.now() - inicio) / 1000);
      console.log(`  ${r.estado} · ${r.nombre_pagina} · ed${r.numero_edicion} · ${seg}s`);
      if (r.estado === 'generada') ok++;
    } catch (e) {
      console.log(`  ERROR · ${String(config.pagina_id)} · ${(e.message || e).slice(0, 90)}`);
    }
  }
  console.log(`listas: ${ok}/${configs.length}`);
  await app.close();
  process.exit(0);
})().catch((e) => { console.log('FALLO', (e.message || String(e)).slice(0, 200)); process.exit(1); });
