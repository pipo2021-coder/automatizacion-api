// Actualiza los indicadores y manda UNA portada de prueba al grupo, con las
// notas reales de hoy. Para verificar en producción un cambio de maqueta sin
// esperar al cron ni disparar las 20.
//
// Levanta SOLO PortadasModule con su conexión a Mongo: nada de AppModule, que
// arranca los workers de BullMQ y le roba jobs al worker real (pasó el
// 2026-08-04).
//
// Uso, dentro del contenedor:
//   node /tmp/prueba-una-portada.js               # lista los medios con notas
//   node /tmp/prueba-una-portada.js <paginaId>    # genera y manda ese
const { NestFactory } = require('/app/node_modules/@nestjs/core');
const { Module } = require('/app/node_modules/@nestjs/common');
const { ConfigModule } = require('/app/node_modules/@nestjs/config');
const { MongooseModule, getModelToken } = require('/app/node_modules/@nestjs/mongoose');
const { ScheduleModule } = require('/app/node_modules/@nestjs/schedule');
const { PortadasModule } = require('/app/dist/portadas/portadas.module');
const { EnvioService } = require('/app/dist/portadas/envio.service');
const { TableroService } = require('/app/dist/portadas/tablero.service');
const { IndicadoresCronService } = require('/app/dist/portadas/indicadores-cron.service');
const { IndicadoresService } = require('/app/dist/portadas/indicadores.service');
const { PortadaConfig } = require('/app/dist/portadas/portada-config.schema');

const PAGINA_ID = process.argv[2];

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

  // Los indicadores primero: el pronóstico semanal que pide el documento
  // editorial no existe hasta que este job corre, y sin él la franja de
  // servicio sale sin la tira de clima.
  console.log('actualizando indicadores...');
  await app.get(IndicadoresCronService).correr();
  const valores = await app.get(IndicadoresService).obtener();
  const regiones = Object.keys(valores.clima_semana_por_region || {});
  console.log(
    `  dólar=${valores.dolar_oficial} (${valores.dolar_fuente}) ufv=${valores.ufv} ` +
      `semana=${regiones.length} regiones ${JSON.stringify(regiones)}`,
  );

  const tablero = app.get(TableroService);
  const configModel = app.get(getModelToken(PortadaConfig.name));

  if (!PAGINA_ID) {
    const configs = await configModel.find({ activa: true }).exec();
    console.log(`\n${configs.length} medios activos:`);
    for (const config of configs) {
      try {
        const t = await tablero.obtenerTablero(String(config.pagina_id));
        const ocupados = t.slots.filter((s) => s.candidato).length;
        console.log(
          `  ${String(config.pagina_id)}  ${t.nombre_pagina.padEnd(22)} ` +
            `${ocupados}/${t.total_slots} notas  ${t.suficientes ? 'ok' : 'INSUFICIENTE'}` +
            `${t.enviada_hoy ? '  (ya enviada hoy)' : ''}`,
        );
      } catch (e) {
        console.log(`  ${String(config.pagina_id)}  ERROR ${(e.message || e).slice(0, 70)}`);
      }
    }
    await app.close();
    process.exit(0);
  }

  const t = await tablero.obtenerTablero(PAGINA_ID);
  console.log(`\ngenerando y mandando: ${t.nombre_pagina} (${t.template_slug})`);
  const r = await app.get(EnvioService).enviar(PAGINA_ID, { disparo: 'manual', forzar: true });
  console.log(`  ${r.estado}${r.motivo ? ' · ' + r.motivo : ''} · ed${r.numero_edicion ?? '?'}`);

  await app.close();
  process.exit(r.estado === 'enviada' ? 0 : 1);
})().catch((e) => {
  console.log('FALLO', (e.message || String(e)).slice(0, 300));
  process.exit(1);
});
