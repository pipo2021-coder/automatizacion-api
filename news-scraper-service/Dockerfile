# news-scraper-service — interno, sin auth. Scraping periódico de fuentes de
# noticias (RSS/HTML) vía ScheduleModule, sin dependencias de sistema para
# renderizar (no FFmpeg, no fuentes).

FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS production
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=builder /app/dist ./dist

EXPOSE 3200
CMD ["node", "dist/main.js"]
