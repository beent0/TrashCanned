import { Test } from '@nestjs/testing';
import { INestApplication, Logger, Type } from '@nestjs/common';
import { Server } from 'http';
import { connect } from 'mqtt';
import request from 'supertest';
import { App } from 'supertest/types';
import { getInternalServiceToken } from '../src/auth/auth.types';
import { CoreModule } from '../src/core/core.module';
import { ESPERA_ENCERRAMENTO_MS } from '../src/encerramento';
import { ExperienceModule } from '../src/experience/experience.module';
import { MonitorizacaoModule } from '../src/monitorizacao/monitorizacao.module';
import { PrismaService } from '../src/prisma/prisma.service';

jest.mock('mqtt', () => ({ connect: jest.fn() }));

const connectMock = connect as jest.MockedFunction<typeof connect>;

function restaurar(chave: string, valor: string | undefined): void {
  if (valor === undefined) delete process.env[chave];
  else process.env[chave] = valor;
}

// Closes the app as on a SIGTERM: Nest's close(signal) is not in INestApplication's type.
function fecharComSigterm(app: INestApplication<App>): Promise<void> {
  return (app as unknown as { close(signal: string): Promise<void> }).close(
    'SIGTERM',
  );
}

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

  it('GET /api/v1/health responde como antes, com o serviço que está a correr', async () => {
    const serviceAntes = process.env.SERVICE;
    process.env.SERVICE = 'monitorizacao';
    try {
      await request(app.getHttpServer())
        .get('/api/v1/health')
        .expect(200)
        .expect((res) =>
          expect(res.body).toEqual({ status: 'ok', service: 'monitorizacao' }),
        );
    } finally {
      restaurar('SERVICE', serviceAntes);
    }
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
          type: 'FeatureCollection',
          features: [
            {
              geometry: {
                type: 'LineString',
                coordinates: [
                  [-25.652, 37.7445],
                  [-25.668739, 37.739612],
                  [-25.652, 37.7445],
                ],
              },
              properties: { summary: { distance: 12340, duration: 960 } },
            },
          ],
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
      coordenadas: [
        [37.7445, -25.652],
        [37.739612, -25.668739],
        [37.7445, -25.652],
      ],
    });
  });
});

// Readiness with the dependencies faked: Postgres through PrismaService, the broker through mqtt.connect.
// usaBaseDados: experience has no database, so Postgres is not part of its readiness.
describe.each<[string, Type, boolean]>([
  ['core', CoreModule, true],
  ['experience', ExperienceModule, false],
  ['monitorizacao', MonitorizacaoModule, true],
])('%s prontidão (e2e)', (_name, root, usaBaseDados) => {
  const mqttUrlAntes = process.env.MQTT_URL;
  let app: INestApplication<App>;
  let clienteMqtt: {
    connected: boolean;
    stream: { destroy: jest.Mock };
    on: jest.Mock;
    subscribe: jest.Mock;
    unsubscribeAsync: jest.Mock;
    endAsync: jest.Mock;
  };
  let baseDados: { $queryRaw: jest.Mock };

  beforeEach(async () => {
    process.env.MQTT_URL = 'mqtt://broker:1883';
    clienteMqtt = {
      connected: true,
      stream: { destroy: jest.fn() },
      on: jest.fn(),
      subscribe: jest.fn(),
      unsubscribeAsync: jest.fn().mockResolvedValue(undefined),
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
    // Listening for real, so the shutdown tests can see when the HTTP server stops.
    await app.listen(0);
  });

  afterEach(async () => {
    // The SIGTERM test already closed it; closing twice is harmless only if the server is still up.
    if ((app.getHttpServer() as unknown as Server).listening) await app.close();
    restaurar('MQTT_URL', mqttUrlAntes);
  });

  // mqtt.js stops reconnecting after a refused CONNACK unless told otherwise: a service that starts before
  // mosquitto-init created its user would stay unready forever (seen in the kind smoke).
  it('volta a tentar ligar-se ao broker depois de uma ligação recusada', () => {
    expect(connectMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ reconnectOnConnackError: true }),
    );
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

  it('no SIGTERM fica não pronto mas vivo durante a espera e só fecha o mqtt depois do servidor HTTP', async () => {
    const servidor = app.getHttpServer() as unknown as Server;
    let ouviaAoFecharMqtt: boolean | undefined;
    clienteMqtt.endAsync.mockImplementation(() => {
      ouviaAoFecharMqtt = servidor.listening;
      return Promise.resolve();
    });

    // close(signal) runs the same hooks as a real SIGTERM; Nest's typings leave the parameter out.
    const encerramento = fecharComSigterm(app);
    await new Promise((r) => setTimeout(r, 200));
    await request(servidor).get('/api/v1/health/ready').expect(503);
    await request(servidor).get('/api/v1/health/live').expect(200);
    expect(clienteMqtt.endAsync).not.toHaveBeenCalled();

    await encerramento;
    expect(ouviaAoFecharMqtt).toBe(false);
  }, 15_000);

  it('com o broker em baixo, o encerramento força o fim do cliente mqtt em vez de esperar por ele', async () => {
    clienteMqtt.connected = false;
    await app.close();
    const [forcar] = clienteMqtt.endAsync.mock.calls[0] as [boolean];
    expect(forcar).toBe(true);
  });

  it('com um broker que parece ligado mas não responde, o encerramento destrói a ligação ao fim de cerca de 2 s', async () => {
    clienteMqtt.unsubscribeAsync.mockReturnValue(new Promise(() => {}));
    clienteMqtt.endAsync.mockReturnValue(new Promise(() => {}));
    const inicio = Date.now();
    await app.close();
    expect(clienteMqtt.stream.destroy).toHaveBeenCalled();
    // monitorizacao: 2 s unsubscribe + 2 s end; core and experience: 2 s end.
    expect(Date.now() - inicio).toBeLessThan(6000);
  }, 10_000);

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

    it('GET /api/v1/health/ready não abre outra consulta enquanto a anterior está pendurada', async () => {
      baseDados.$queryRaw.mockReturnValue(new Promise(() => {}));
      const servidor = app.getHttpServer();
      await request(servidor).get('/api/v1/health/ready').expect(503);
      const inicio = Date.now();
      await request(servidor)
        .get('/api/v1/health/ready')
        .expect(503)
        .expect((res) =>
          expect(res.body).toMatchObject({
            error: { postgres: { status: 'down' } },
          }),
        );
      expect(Date.now() - inicio).toBeLessThan(1000);
      expect(baseDados.$queryRaw).toHaveBeenCalledTimes(1);
    }, 10_000);
  }
});

// Start in any order (KAN-74): with the real PrismaService and Postgres unreachable, the service still boots;
// the pg adapter connects lazily, so readiness is what keeps traffic away until the database answers.
describe.each<[string, Type]>([
  ['core', CoreModule],
  ['monitorizacao', MonitorizacaoModule],
])('%s sem base de dados no arranque (e2e)', (_name, root) => {
  const databaseUrlAntes = process.env.DATABASE_URL;
  const mqttUrlAntes = process.env.MQTT_URL;
  let app: INestApplication<App>;

  beforeEach(async () => {
    process.env.DATABASE_URL =
      'postgresql://ninguem:nada@127.0.0.1:1/inexistente';
    process.env.MQTT_URL = 'mqtt://broker:1883';
    connectMock.mockReset().mockReturnValue({
      connected: true,
      on: jest.fn(),
      subscribe: jest.fn(),
      unsubscribeAsync: jest.fn().mockResolvedValue(undefined),
      endAsync: jest.fn().mockResolvedValue(undefined),
    } as never);

    const moduleFixture = await Test.createTestingModule({
      imports: [root],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    // Listening for real, so the shutdown tests can see when the HTTP server stops.
    await app.listen(0);
  });

  afterEach(async () => {
    if ((app.getHttpServer() as unknown as Server).listening) await app.close();
    // Restore the two keys rather than swapping process.env for a plain object.
    restaurar('DATABASE_URL', databaseUrlAntes);
    restaurar('MQTT_URL', mqttUrlAntes);
  });

  it('no SIGTERM só desliga o Prisma depois do servidor HTTP fechar', async () => {
    const servidor = app.getHttpServer() as unknown as Server;
    const prisma = app.get(PrismaService);
    let ouviaAoDesligar: boolean | undefined;
    const desligar = prisma.$disconnect.bind(prisma);
    jest.spyOn(prisma, '$disconnect').mockImplementation(() => {
      ouviaAoDesligar = servidor.listening;
      return desligar();
    });

    await fecharComSigterm(app);

    expect(ouviaAoDesligar).toBe(false);
  }, 15_000);

  it('no SIGTERM, um Prisma que nunca acaba de desligar só segura o encerramento cerca de 5 s', async () => {
    const prisma = app.get(PrismaService);
    jest
      .spyOn(prisma, '$disconnect')
      .mockReturnValue(new Promise<void>(() => {}));
    const aviso = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const inicio = Date.now();

    await fecharComSigterm(app);
    const avisos = aviso.mock.calls.map(([mensagem]) => String(mensagem));
    aviso.mockRestore();

    // The 5 s drain wait, then at most the 5 s cap on the Prisma close.
    expect(Date.now() - inicio).toBeLessThan(ESPERA_ENCERRAMENTO_MS + 6_500);
    expect(avisos).toContainEqual(
      expect.stringContaining('"evento":"fim_prisma_forcado"'),
    );
  }, 20_000);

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

describe('validação de segredos no arranque (KAN-105)', () => {
  const envOriginal = { ...process.env };

  afterEach(() => {
    process.env = { ...envOriginal };
  });

  it.each<[string, Type]>([
    ['core', CoreModule],
    ['experience', ExperienceModule],
    ['monitorizacao', MonitorizacaoModule],
  ])(
    '%s recusa iniciar sem JWT_SECRET ou INTERNAL_SERVICE_TOKEN fora de dev',
    async (_nome, modulo) => {
      process.env.NODE_ENV = 'production';
      delete process.env.ALLOW_DEV_SECRETS;
      delete process.env.JWT_SECRET;
      process.env.INTERNAL_SERVICE_TOKEN = 'token-teste';

      await expect(
        Test.createTestingModule({ imports: [modulo] }).compile(),
      ).rejects.toThrow(/JWT_SECRET/);

      process.env.JWT_SECRET = 'segredo-teste';
      delete process.env.INTERNAL_SERVICE_TOKEN;

      await expect(
        Test.createTestingModule({ imports: [modulo] }).compile(),
      ).rejects.toThrow(/INTERNAL_SERVICE_TOKEN/);
    },
  );
});
