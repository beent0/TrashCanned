import { Test } from '@nestjs/testing';
import { INestApplication, Type } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { CoreModule } from '../src/core/core.module';
import { ExperienceModule } from '../src/experience/experience.module';
import { MonitorizacaoModule } from '../src/monitorizacao/monitorizacao.module';

describe.each<[string, Type, string]>([
  ['core', CoreModule, '/api/v1/process/contentores'],
  ['experience', ExperienceModule, '/api/v1/exp/me'],
  [
    'monitorizacao',
    MonitorizacaoModule,
    '/api/v1/process/monitorizacao/leituras',
  ],
])('%s (e2e)', (_name, root, protectedPath) => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [root],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  it('GET /api/v1/health', () => {
    return request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200)
      .expect((res) => expect(res.body).toMatchObject({ status: 'ok' }));
  });

  it(`rejeita ${protectedPath} sem token (401)`, () => {
    return request(app.getHttpServer()).get(protectedPath).expect(401);
  });

  afterEach(async () => {
    await app.close();
  });
});
