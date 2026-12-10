import { Test } from '@nestjs/testing';
import { INestApplication, Type } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { getInternalServiceToken } from '../src/auth/auth.types';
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

describe('POST /api/v1/system/otimizacao/direcoes (e2e)', () => {
  let app: INestApplication<App>;
  const chaveOriginal = process.env.ORS_API_KEY;
  let fetchSpy: jest.SpyInstance;

  beforeEach(async () => {
    process.env.ORS_API_KEY = 'chave-e2e';
    fetchSpy = jest.spyOn(global, 'fetch');
    const moduleFixture = await Test.createTestingModule({
      imports: [CoreModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterEach(async () => {
    fetchSpy.mockRestore();
    if (chaveOriginal === undefined) delete process.env.ORS_API_KEY;
    else process.env.ORS_API_KEY = chaveOriginal;
    await app.close();
  });

  it('rejeita sem token de serviço (401)', () => {
    return request(app.getHttpServer())
      .post('/api/v1/system/otimizacao/direcoes')
      .send({ ponto_partida: [37.74, -25.65], paragens: [[37.73, -25.66]] })
      .expect(401);
  });

  it('valida payload (400) e devolve distância e duração reais do ORS (200)', async () => {
    const token = getInternalServiceToken();

    await request(app.getHttpServer())
      .post('/api/v1/system/otimizacao/direcoes')
      .set('Authorization', `Bearer ${token}`)
      .send({ ponto_partida: [37.74, -25.65], paragens: [] })
      .expect(400);

    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          routes: [{ summary: { distance: 12340, duration: 960 } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await request(app.getHttpServer())
      .post('/api/v1/system/otimizacao/direcoes')
      .set('Authorization', `Bearer ${token}`)
      .send({
        ponto_partida: [37.7445, -25.652],
        paragens: [[37.739612, -25.668739]],
      })
      .expect(200);

    expect(res.body).toEqual({
      distancia_total_km: 12.34,
      duracao_total_min: 16,
    });
  });
});
