import { NestFactory } from '@nestjs/core';
import { Type } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { configurarApp } from './configurar-app';
import { CoreModule } from './core/core.module';
import { ExperienceModule } from './experience/experience.module';
import { MonitorizacaoModule } from './monitorizacao/monitorizacao.module';
import { servicoAtual } from './servicos-internos';

// One codebase, three deployments (Fase 3, decisão 2): SERVICE picks the root module.
const modules: Record<string, Type> = {
  core: CoreModule,
  experience: ExperienceModule,
  monitorizacao: MonitorizacaoModule,
};

async function bootstrap() {
  const service = servicoAtual();
  const root = modules[service];
  if (!root) throw new Error(`Unknown SERVICE "${service}"`);
  const app = await NestFactory.create<NestExpressApplication>(root);
  configurarApp(app);
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3000);
}

bootstrap().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
