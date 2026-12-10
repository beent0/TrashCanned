import { NestExpressApplication } from '@nestjs/platform-express';

export function configurarApp(app: NestExpressApplication) {
  app.setGlobalPrefix('api/v1');
  // 1 hop: the Traefik Ingress, which replaces any X-Forwarded-For sent by the client.
  // shortcut: docker-compose exposes Experience directly on :8080, so a client there can spoof X-Forwarded-For and dodge the login limiter; put a proxy in front if compose is ever used outside dev.
  app.set('trust proxy', 1);
}
