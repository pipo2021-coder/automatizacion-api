# orchestrator — de cara al usuario (auth JWT, cola BullMQ, WebSocket).
# bcrypt es un módulo nativo; build-essential/python3 solo hacen falta si no
# hay un binario prebuilt para esta combinación de plataforma/Node, se
# quedan únicamente en el stage builder.
#
# ffmpeg (system, no es paquete npm) hace falta acá también, no solo en
# render-service — GET /renders/:id/preview?thumbnail=true corre un
# `spawn('ffmpeg', ...)` directo en este proceso para extraer 1 frame de
# un video ya renderizado (ver renders.controller.ts). Bug real: faltaba
# en la imagen, invisible en dev local porque ese entorno ya tenía ffmpeg
# instalado a nivel sistema — solo se manifestó como 500 en producción.
#
# yt-dlp (pineado, del release de GitHub) es dependencia de sistema de este
# servicio — descarga de video por URL (TikTok/Facebook/Instagram, ver
# download-queue/).
#
# SE INSTALA POR pip EN UN VENV, no como binario standalone ("yt-dlp_linux")
# ni como zipapp plano, y por eso este stage CONSERVA python3 en vez de
# purgarlo. El motivo es TikTok, y es al revés de lo que decía este
# comentario hasta el 2026-09-03:
#
#   El standalone bundlea `curl_cffi`, y el extractor de TikTok lo usa para
#   imitar el TLS de Chrome. Ese cliente imitado es EXACTAMENTE el que TikTok
#   desafía: medido el 2026-09-03 desde el contenedor de producción, mismo IP
#   y mismos minutos, yt-dlp standalone trajo la página de verificación 8 de
#   8 veces, mientras un cliente HTTP común desde el MISMO contenedor trajo
#   la página buena 7 de 12. O sea: el IP del server nunca estuvo bloqueado
#   —conclusión que se sostuvo (mal) desde el 2026-08-10 y motivó una caza de
#   proxies que no hacía falta—, lo que se marca es la impersonation.
#   Cambiar de target (chrome-136/chrome-133/safari-17.2) no ayuda: 0/3 cada
#   uno.
#
# Ahora bien, sacar curl_cffi NO ALCANZA, y esto costó una vuelta más: el
# zipapp plano tampoco sirve porque deja a yt-dlp con UN SOLO request
# handler (`urllib`). Medido en la imagen: `Request Handlers: urllib` contra
# `urllib, requests, websockets` de un pip install. yt-dlp prefiere el
# handler `requests` (urllib3) cuando está, y con urllib pelado TikTok
# responde la página de verificación IGUAL que con impersonation —
# verificado desde una IP residencial limpia, 4/4 fallos.
#
# `pip install yt-dlp` (sin extras) instala requests/urllib3/brotli/certifi
# y NO instala curl_cffi (vive en el extra `curl-cffi`). Es exactamente la
# combinación que venía funcionando en las máquinas de desarrollo, y de ahí
# la vieja confusión "en la Mac sí, en el server no": nunca fue el IP, era
# el paquete.
#
# Contrapartida conocida y aceptada: sin impersonation, TikTok a veces
# responde "Unable to extract universal data for rehydration" (~1 de 3). Es
# un error TRANSITORIO y la cola lo reintenta; el standalone, en cambio,
# fallaba SIEMPRE. Ver `clasificarError` en yt-dlp-client.ts.
#
# No dejar envejecer el pin: los extractores de TikTok/Facebook se rompen y
# se arreglan release a release.

FROM node:22-bookworm-slim AS builder
WORKDIR /app
# La ruta de ESTE server a Fastly (deb.debian.org) es intermitente. Medido el
# 2026-09-08 desde dentro de un container EN el server: http://deb.debian.org
# 4/8, http://cdn-aws.deb.debian.org 8/8. Con 3 indices por bajar, ese 50%
# tumbo el deploy entero en `apt-get update` (exit 100, "Unable to locate
# package python3" — el sintoma miente, no falta el paquete, falta el indice).
# Los dos son alias oficiales de Debian. HTTPS no es opcion aca: la base no
# trae ca-certificates todavia, y apt valida por firma GPG igual.
RUN sed -i 's|//deb\.debian\.org|//cdn-aws.deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
  && echo 'Acquire::Retries "8";' > /etc/apt/apt.conf.d/80-retries
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-trixie-slim AS production
WORKDIR /app
ENV NODE_ENV=production
# La ruta de ESTE server a Fastly (deb.debian.org) es intermitente. Medido el
# 2026-09-08 desde dentro de un container EN el server: http://deb.debian.org
# 4/8, http://cdn-aws.deb.debian.org 8/8. Con 3 indices por bajar, ese 50%
# tumbo el deploy entero en `apt-get update` (exit 100, "Unable to locate
# package python3" — el sintoma miente, no falta el paquete, falta el indice).
# Los dos son alias oficiales de Debian. HTTPS no es opcion aca: la base no
# trae ca-certificates todavia, y apt valida por firma GPG igual.
RUN sed -i 's|//deb\.debian\.org|//cdn-aws.deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
  && echo 'Acquire::Retries "8";' > /etc/apt/apt.conf.d/80-retries
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-venv make g++ ffmpeg ca-certificates \
  && python3 -m venv /opt/ytdlp \
  && /opt/ytdlp/bin/pip install --no-cache-dir --quiet "yt-dlp[default]==2026.7.4" \
  && ln -s /opt/ytdlp/bin/yt-dlp /usr/local/bin/yt-dlp \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
# `python3` NO se purga: el yt-dlp del venv lo necesita en RUNTIME (a
# diferencia del standalone, que traía su propio intérprete embebido). Si
# alguien lo vuelve a agregar a este purge, la descarga por URL deja de
# funcionar entera — y el contenedor arranca igual, healthcheck en verde:
# se ve recién al primer job de descarga.
RUN npm ci --omit=dev \
  && apt-get purge -y --auto-remove make g++ \
  && npm cache clean --force
COPY --from=builder /app/dist ./dist
# Los templates de portada NO son código compilado: TemplateRegistry los lee de
# disco en runtime desde process.cwd()/portada-templates (el .hbs, el .json de
# slots y los assets de cada medio). Sin esta línea la imagen bootea, mapea las
# rutas y registra el cron, pero el registry encuentra 0 templates y ninguna
# portada se puede generar — falla recién al primer render, no al arrancar.
COPY portada-templates ./portada-templates

EXPOSE 3100
CMD ["node", "dist/main.js"]
