import { NestExpressApplication } from '@nestjs/platform-express';

export function configurarApp(app: NestExpressApplication) {
  app.setGlobalPrefix('api/v1');
  // shortcut: in docker-compose Experience is exposed directly on :8080, so a client can spoof X-Forwarded-For and dodge the login limiter; fine for dev, Traefik overwrites the header in k8s.
  app.set('trust proxy', 1);
}
