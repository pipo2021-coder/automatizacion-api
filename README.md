# Automatizacion API

Backend for a news-cover automation platform. It collects news, renders branded cover
images/videos and queues them for publishing to social networks.

## Services

| Service | Stack | Role |
| --- | --- | --- |
| `orchestrator` | NestJS, MongoDB, Redis + BullMQ, JWT | Main API, job queues, templates, publishing flow |
| `render-service` | NestJS, FFmpeg | Renders covers (image/video) from templates |
| `news-scraper-service` | NestJS, MongoDB | Periodically collects news from configured sources |

Everything runs with Docker Compose.

## Run locally

```bash
cp .env.example .env
# also copy each service's .env.example to .env and fill in your own values
docker compose up --build
```

Each service has its own tests (`npm test` inside the service folder).

## Notes

All hostnames and credentials were removed. Use your own `.env` values; never commit them.
