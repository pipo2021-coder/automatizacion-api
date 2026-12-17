# render-service — interno, sin auth, un render síncrono por request.
# Necesita FFmpeg (libx264/libfreetype) en runtime — no es una dependencia
# npm, se invoca como binario del sistema (ver src/render/render.service.ts,
# src/render/probe.ts).

FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS production
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=builder /app/dist ./dist
# Radar Illimani + la fuente default son la única línea gráfica versionada
# (ver .gitignore) — sirven para inicializar el volumen de /app/assets en el
# primer arranque; el resto de páginas se sube vía POST /paginas/:id/linea-grafica
# y queda solo en el volumen persistente.
COPY assets ./assets
# `muestras/` NO va dentro de `assets/` a propósito: en producción
# `/app/assets` es el volumen NFS `render_assets_nfs` (ver
# docker-compose.yml), montado sobre `<NAS_IP>:/mnt/storage/
# automatizacion/render_assets`, YA POBLADO. Docker solo siembra un volumen
# nombrado desde la imagen cuando está VACÍO — un mount ya poblado tapa
# cualquier archivo que la imagen traiga debajo, así que algo agregado
# dentro de `assets/` en el repo nunca llega al filesystem real del
# contenedor. Misma lección que `portada-templates` (CLAUDE.md §6): boot
# sano, healthcheck verde, 0 archivos adentro — el síntoma solo aparece en
# el primer uso real. Las muestras de `/preview` son fixtures DEL CÓDIGO
# (nadie las sube, a diferencia de los SVG de línea gráfica), así que viven
# en un directorio propio que ningún volumen monta.
COPY muestras ./muestras

EXPOSE 3000
CMD ["node", "dist/main.js"]
