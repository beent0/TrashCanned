import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { Role } from '@prisma/client';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { io, Socket } from 'socket.io-client';
import { AuthModule } from '../auth/auth.module';
import { EventosGateway } from './eventos.gateway';

interface Ligacao {
  socket: Socket;
  recebidos: { evento: string; payload: unknown }[];
}

describe('EventosGateway', () => {
  let app: INestApplication;
  let gateway: EventosGateway;
  let jwt: JwtService;
  let url: string;
  const abertas: Socket[] = [];

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [AuthModule],
      providers: [EventosGateway],
    }).compile();
    modulo.useLogger(false);
    app = modulo.createNestApplication();
    await app.listen(0, '127.0.0.1');
    const servidor = app.getHttpServer() as Server;
    const { port } = servidor.address() as AddressInfo;
    url = `http://127.0.0.1:${port}`;
    gateway = app.get(EventosGateway);
    jwt = app.get(JwtService);
  });

  afterEach(() => {
    abertas.splice(0).forEach((s) => s.disconnect());
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  function token(sub: number, role: Role, expiresIn = 3600): string {
    return jwt.sign(
      { sub, email: `u${sub}@trashcanned.pt`, role },
      { expiresIn },
    );
  }

  function abrir(auth: Record<string, unknown>): Socket {
    const socket = io(url, {
      path: '/ws',
      transports: ['websocket'],
      auth,
      reconnection: false,
      forceNew: true,
    });
    abertas.push(socket);
    return socket;
  }

  async function ligar(sub: number, role: Role): Promise<Ligacao> {
    const socket = abrir({ token: token(sub, role) });
    const recebidos: Ligacao['recebidos'] = [];
    socket.onAny((evento: string, payload: unknown) =>
      recebidos.push({ evento, payload }),
    );
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', reject);
    });
    return { socket, recebidos };
  }

  function proximo(ligacao: Ligacao, evento: string): Promise<unknown> {
    return new Promise((resolve) => ligacao.socket.once(evento, resolve));
  }

  // Negative checks run after the positive ones resolved, plus a short margin for anything still in flight.
  const margem = () => new Promise((resolve) => setTimeout(resolve, 150));

  function entregar(topico: string, payload: unknown): void {
    gateway.entregar(topico, Buffer.from(JSON.stringify(payload)));
  }

  const nivel = {
    contentor_id: 'CNT-MIR-004',
    sensor_id: 'SNS-SIM-001',
    nivel_enchimento: 82.5,
    data_hora: '2026-12-07T10:00:00.000Z',
  };

  it('entrega nivel.atualizado a um supervisor com o payload do MQTT inalterado', async () => {
    const supervisor = await ligar(4, Role.SUPERVISOR);

    const recebido = proximo(supervisor, 'nivel.atualizado');
    entregar('eventos/nivel/atualizado', nivel);

    expect(await recebido).toEqual(nivel);
  });

  const alerta = {
    id: 7,
    tipo: 'CONTENTOR_CHEIO',
    estado: 'ATIVO',
    data: '2026-12-07T10:00:00.000Z',
    descricao: 'CNT-MIR-004 atingiu 96.2% (limiar crítico 95%).',
    contentor_id: 'CNT-MIR-004',
    sensor_id: null,
    reconhecido_por_id: null,
    resolvido_por_id: null,
  };

  it.each([
    ['eventos/nivel/atualizado', 'nivel.atualizado', nivel],
    ['eventos/alerta/criado', 'alerta.criado', alerta],
    [
      'eventos/alerta/atualizado',
      'alerta.atualizado',
      { ...alerta, estado: 'RESOLVIDO' },
    ],
  ])(
    'entrega %s a SUPERVISOR, OPERADOR e TECNICO, e nada a ADMIN',
    async (topico, evento, payload) => {
      const supervisor = await ligar(4, Role.SUPERVISOR);
      const operador = await ligar(12, Role.OPERADOR);
      const tecnico = await ligar(20, Role.TECNICO);
      const admin = await ligar(1, Role.ADMIN);

      const recebidos = [supervisor, operador, tecnico].map((l) =>
        proximo(l, evento),
      );
      entregar(topico, payload);

      expect(await Promise.all(recebidos)).toEqual([payload, payload, payload]);
      await margem();
      expect(admin.recebidos).toEqual([]);
    },
  );

  function recusa(auth: Record<string, unknown>): Promise<string> {
    const socket = abrir(auth);
    return new Promise((resolve, reject) => {
      socket.once('connect', () => reject(new Error('ligação aceite')));
      socket.once('connect_error', (erro: Error) => resolve(erro.message));
    });
  }

  it.each([
    ['sem token', {}],
    ['com token vazio', { token: '' }],
    ['com token malformado', { token: 'nao-e-um-jwt' }],
    [
      'com token assinado com outro segredo',
      {
        token: new JwtService({ secret: 'outro-segredo' }).sign({
          sub: 4,
          email: 'u4@trashcanned.pt',
          role: Role.SUPERVISOR,
        }),
      },
    ],
  ])('recusa a ligação %s', async (_caso, auth) => {
    expect(await recusa(auth)).toBe('Token em falta, expirado ou inválido.');
  });

  it('recusa a ligação com token expirado', async () => {
    const expirado = jwt.sign(
      { sub: 4, email: 'u4@trashcanned.pt', role: Role.SUPERVISOR },
      { expiresIn: -10 },
    );
    expect(await recusa({ token: expirado })).toBe(
      'Token em falta, expirado ou inválido.',
    );
  });
});
