import { Test } from '@nestjs/testing';
import { INestApplication, Type } from '@nestjs/common';
import { connect } from 'mqtt';
import request from 'supertest';
import { App } from 'supertest/types';
import { CoreModule } from '../src/core/core.module';
import { ExperienceModule } from '../src/experience/experience.module';
import { MonitorizacaoModule } from '../src/monitorizacao/monitorizacao.module';
import { PrismaService } from '../src/prisma/prisma.service';

jest.mock('mqtt', () => ({ connect: jest.fn() }));

const connectMock = connect as jest.MockedFunction<typeof connect>;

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

  it('GET /api/v1/health/live responde 200 sem dependências ligadas', () => {
    return request(app.getHttpServer())
      .get('/api/v1/health/live')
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

// Readiness with the dependencies faked: Postgres through PrismaService, the broker through mqtt.connect.
// usaBaseDados: experience has no database, so Postgres is not part of its readiness.
describe.each<[string, Type, boolean]>([
  ['core', CoreModule, true],
  ['experience', ExperienceModule, false],
  ['monitorizacao', MonitorizacaoModule, true],
])('%s prontidão (e2e)', (_name, root, usaBaseDados) => {
  const mqttUrlOriginal = process.env.MQTT_URL;
  let app: INestApplication<App>;
  let clienteMqtt: {
    connected: boolean;
    on: jest.Mock;
    subscribe: jest.Mock;
    unsubscribe: jest.Mock;
    endAsync: jest.Mock;
  };
  let baseDados: { $queryRaw: jest.Mock };

  beforeEach(async () => {
    process.env.MQTT_URL = 'mqtt://broker:1883';
    clienteMqtt = {
      connected: true,
      on: jest.fn(),
      subscribe: jest.fn(),
      unsubscribe: jest.fn(),
      endAsync: jest.fn().mockResolvedValue(undefined),
    };
    connectMock.mockReset().mockReturnValue(clienteMqtt as never);
    baseDados = { $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]) };

    const moduleFixture = await Test.createTestingModule({ imports: [root] })
      .overrideProvider(PrismaService)
      .useValue(baseDados)
      .compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    process.env.MQTT_URL = mqttUrlOriginal;
  });

  it('GET /api/v1/health/ready responde 200 com a base de dados e o broker a responder', () => {
    return request(app.getHttpServer())
      .get('/api/v1/health/ready')
      .expect(200)
      .expect((res) => expect(res.body).toMatchObject({ status: 'ok' }));
  });

  it('GET /api/v1/health/ready responde 503 e nomeia o mqtt com o broker desligado', () => {
    clienteMqtt.connected = false;
    return request(app.getHttpServer())
      .get('/api/v1/health/ready')
      .expect(503)
      .expect((res) =>
        expect(res.body).toMatchObject({
          status: 'error',
          error: { mqtt: { status: 'down' } },
        }),
      );
  });

  it(`GET /api/v1/health/ready ${usaBaseDados ? 'responde 503 e nomeia o postgres' : 'ignora o postgres'} com a base de dados em baixo`, () => {
    baseDados.$queryRaw.mockRejectedValue(new Error('connection refused'));
    const pedido = request(app.getHttpServer()).get('/api/v1/health/ready');
    if (!usaBaseDados) return pedido.expect(200);
    return pedido.expect(503).expect((res) =>
      expect(res.body).toMatchObject({
        status: 'error',
        error: { postgres: { status: 'down' } },
      }),
    );
  });

  if (usaBaseDados) {
    it('GET /api/v1/health/ready desiste da base de dados pendurada em cerca de 2 s e responde 503', async () => {
      baseDados.$queryRaw.mockReturnValue(new Promise(() => {}));
      const inicio = Date.now();
      await request(app.getHttpServer())
        .get('/api/v1/health/ready')
        .expect(503)
        .expect((res) =>
          expect(res.body).toMatchObject({
            error: { postgres: { status: 'down' } },
          }),
        );
      expect(Date.now() - inicio).toBeLessThan(3000);
    });
  }
});

// Start in any order (KAN-74): with the real PrismaService and Postgres unreachable, the service still boots;
// the pg adapter connects lazily, so readiness is what keeps traffic away until the database answers.
describe.each<[string, Type]>([
  ['core', CoreModule],
  ['monitorizacao', MonitorizacaoModule],
])('%s sem base de dados no arranque (e2e)', (_name, root) => {
  const ambienteOriginal = { ...process.env };
  let app: INestApplication<App>;

  beforeEach(async () => {
    process.env.DATABASE_URL =
      'postgresql://ninguem:nada@127.0.0.1:1/inexistente';
    process.env.MQTT_URL = 'mqtt://broker:1883';
    connectMock.mockReset().mockReturnValue({
      connected: true,
      on: jest.fn(),
      subscribe: jest.fn(),
      unsubscribe: jest.fn(),
      endAsync: jest.fn().mockResolvedValue(undefined),
    } as never);

    const moduleFixture = await Test.createTestingModule({
      imports: [root],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    process.env = ambienteOriginal;
  });

  it('arranca, responde a live e fica não pronto a nomear o postgres', async () => {
    await request(app.getHttpServer()).get('/api/v1/health/live').expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/health/ready')
      .expect(503)
      .expect((res) =>
        expect(res.body).toMatchObject({
          error: { postgres: { status: 'down' } },
        }),
      );
  });
});
