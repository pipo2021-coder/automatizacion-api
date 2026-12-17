# Herramientas de portadas

Scripts de operación, no parte del build. Se corren a mano desde `orchestrator/`
con `node scripts/portadas/<script>.js` y necesitan `npm run build` previo
(leen de `dist/`).

| Script | Para qué |
|---|---|
| `medir-cajas.js <slug>` | Mide, con el mismo Chrome que rasteriza las portadas, cuánto texto entra de verdad en cada espacio de un template. Rellena cada campo con texto del máximo declarado y reporta cuánto desborda de la caja real. Es la herramienta que destrabó los "textos incompletos": el presupuesto del `template.json` es una estimación de diseño y la caja real suele ser menor. |
| `medir-alto.js [slug...]` | Comprueba que la hoja siga cerrando en A4 (1123px) con todos los campos llenos al máximo. Corre con el Chrome de la Mac, no toca el server; sin argumentos mide los 20 y sale con código 1 si alguno desborda. Es el chequeo de antes de deployar un cambio de maqueta. |
| `regenerar.js` | Rearma portadas de una fecha sin esperar al cron. |
| `reenviar-portadas.js` | Despacha al grupo portadas ya generadas. |
| `regenerar-y-enviar.js <fecha> [--enviar]` | Rearma las portadas de una fecha **y** las despacha al grupo, en dos fases (todas armadas primero, despues todas mandadas seguidas), igual que el cron. El envio pasa por `EnvioService.despachar`, asi que sale sin caption y marca `enviada`: no duplica el envio a mano. Sin `--enviar` solo rearma. Aborta si el build del contenedor es anterior al arreglo de los textos cortados (`VERSION_AJUSTE < 8`) — regenerar con el codigo viejo devuelve los mismos textos cacheados y quema un numero de edicion por medio; `--igual` lo saltea. |
| `migrar-borradores-a-edicion.js` | **De una sola vez, con el deploy del borrador-por-edición.** Re-keyea `portada_borradores.fecha` de día de curación a fecha de la edición (día + 1), fusionando contra el documento vacío que haya dejado un tablero abierto pasada la medianoche. Sin `--aplicar` es simulacro. |

## Cuidado al correr contra producción

`medir-cajas.js` entra por ssh al contenedor de jsreport del server: solo mide,
no toca datos. Los otros tres sí escriben.

**Nunca levantar `AppModule` dentro del contenedor de producción**: arranca un
segundo worker de BullMQ que le roba jobs al real (ya pasó — dejó 6 renders
colgados). Instanciar a mano solo las clases necesarias, como hacen estos
scripts. Antes de recrear el container, verificar `LLEN bull:render:active` en 0.
