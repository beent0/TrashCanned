import { INestApplication, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { Role } from '@prisma/client';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { io, Socket } from 'socket.io-client';
import { AuthModule } from '../auth/auth.module';
import { getJwtSecret } from '../auth/auth.types';
import { UtilizadorAtivoService } from '../auth/utilizador-ativo.service';
import { EventosGateway } from './eventos.gateway';

interface Ligacao {
  socket: Socket;
  recebidos: { evento: string; payload: unknown }[];
}

describe('EventosGateway', () => {
  let app: INestApplication;
  let gateway: EventosGateway;
  let jwt: JwtService;
  let utilizadorAtivo: UtilizadorAtivoService;
  let estaAtivoSpy: jest.SpyInstance;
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
    utilizadorAtivo = app.get(UtilizadorAtivoService);
  });

  beforeEach(() => {
    utilizadorAtivo.limparCache();
    estaAtivoSpy = jest
      .spyOn(utilizadorAtivo, 'estaAtivo')
      .mockResolvedValue(true);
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

  const alertaSensor = {
    ...alerta,
    id: 8,
    tipo: 'SENSOR_SEM_COMUNICACAO',
    descricao:
      'Sensor SNS-SIM-001 (CNT-MIR-004) sem leituras desde 07-12-2026 08:40 (Açores) (janela de 15 min).',
    sensor_id: 'SNS-SIM-001',
  };

  // Who receives what, by role; ADMIN never receives live events.
  async function ligarPerfis() {
    return {
      supervisor: await ligar(4, Role.SUPERVISOR),
      operador: await ligar(12, Role.OPERADOR),
      tecnico: await ligar(20, Role.TECNICO),
      admin: await ligar(1, Role.ADMIN),
    };
  }

  it('entrega nivel.atualizado a SUPERVISOR, OPERADOR e TECNICO, e nada a ADMIN', async () => {
    const { supervisor, operador, tecnico, admin } = await ligarPerfis();

    const recebidos = [supervisor, operador, tecnico].map((l) =>
      proximo(l, 'nivel.atualizado'),
    );
    entregar('eventos/nivel/atualizado', nivel);

    expect(await Promise.all(recebidos)).toEqual([nivel, nivel, nivel]);
    await margem();
    expect(admin.recebidos).toEqual([]);
  });

  it.each([
    ['eventos/alerta/criado', 'alerta.criado', alerta],
    [
      'eventos/alerta/criado',
      'alerta.criado',
      { ...alerta, tipo: 'CONTENTOR_QUASE_CHEIO' },
    ],
    [
      'eventos/alerta/atualizado',
      'alerta.atualizado',
      { ...alerta, estado: 'RESOLVIDO' },
    ],
  ])(
    'entrega %s de enchimento só a SUPERVISOR e OPERADOR',
    async (topico, evento, payload) => {
      const { supervisor, operador, tecnico, admin } = await ligarPerfis();

      const recebidos = [supervisor, operador].map((l) => proximo(l, evento));
      entregar(topico, payload);

      expect(await Promise.all(recebidos)).toEqual([payload, payload]);
      await margem();
      expect(tecnico.recebidos).toEqual([]);
      expect(admin.recebidos).toEqual([]);
    },
  );

  it.each([
    ['eventos/alerta/criado', 'alerta.criado', alertaSensor],
    [
      'eventos/alerta/atualizado',
      'alerta.atualizado',
      { ...alertaSensor, estado: 'RESOLVIDO' },
    ],
  ])(
    'entrega %s de SENSOR_SEM_COMUNICACAO só ao TECNICO',
    async (topico, evento, payload) => {
      const { supervisor, operador, tecnico, admin } = await ligarPerfis();

      const recebido = proximo(tecnico, evento);
      entregar(topico, payload);

      expect(await recebido).toEqual(payload);
      await margem();
      expect(supervisor.recebidos).toEqual([]);
      expect(operador.recebidos).toEqual([]);
      expect(admin.recebidos).toEqual([]);
    },
  );

  const rota = {
    id: 18,
    data: '2026-12-07',
    estado: 'APROVADA',
    deposito_id: 1,
    supervisor_id: 4,
    operador_id: 12,
    otimizada: true,
    distancia_estimada_km: 24.6,
    duracao_estimada_min: 48,
    hora_inicio: null,
    hora_fim: null,
    paragens: [],
  };
  const recolha = {
    recolha_id: 88,
    rota_id: 18,
    paragem_id: 51,
    operador_id: 12,
    contentor_id: 'CNT-MIR-004',
    sensor_id: 'SNS-SIM-001',
    data_hora: '2026-12-07T10:00:00.000Z',
  };

  it.each([
    ['eventos/rota/gerada', 'rota.gerada', rota],
    [
      'eventos/rota/atualizada',
      'rota.atualizada',
      { ...rota, estado: 'EM_CURSO' },
    ],
    ['eventos/recolha/registada', 'recolha.registada', recolha],
  ])(
    'entrega %s ao SUPERVISOR e só ao OPERADOR indicado em operador_id',
    async (topico, evento, payload) => {
      const supervisor = await ligar(4, Role.SUPERVISOR);
      const operadorDaRota = await ligar(12, Role.OPERADOR);
      const outroOperador = await ligar(13, Role.OPERADOR);
      const tecnico = await ligar(20, Role.TECNICO);
      const admin = await ligar(1, Role.ADMIN);

      const recebidos = [supervisor, operadorDaRota].map((l) =>
        proximo(l, evento),
      );
      entregar(topico, payload);

      expect(await Promise.all(recebidos)).toEqual([payload, payload]);
      await margem();
      expect(outroOperador.recebidos).toEqual([]);
      expect(tecnico.recebidos).toEqual([]);
      expect(admin.recebidos).toEqual([]);
    },
  );

  it('entrega uma rota ainda sem operador (operador_id null) só ao SUPERVISOR', async () => {
    const gerada = {
      ...rota,
      id: 42,
      estado: 'GERADA',
      supervisor_id: null,
      operador_id: null,
    };
    const supervisor = await ligar(4, Role.SUPERVISOR);
    const operador = await ligar(12, Role.OPERADOR);
    const tecnico = await ligar(20, Role.TECNICO);
    const admin = await ligar(1, Role.ADMIN);

    const recebido = proximo(supervisor, 'rota.gerada');
    entregar('eventos/rota/gerada', gerada);

    expect(await recebido).toEqual(gerada);
    await margem();
    expect(operador.recebidos).toEqual([]);
    expect(tecnico.recebidos).toEqual([]);
    expect(admin.recebidos).toEqual([]);
  });

  it.each([
    [
      'eventos/nivel/atualizado',
      'isto não é json',
      'Payload não é JSON válido',
    ],
    ['eventos/alerta/criado', '[1, 2]', 'Payload não é um objeto JSON'],
    [
      'eventos/alerta/criado',
      JSON.stringify({ ...alerta, tipo: undefined }),
      'tipo de alerta em falta ou desconhecido',
    ],
    [
      'eventos/alerta/atualizado',
      JSON.stringify({ ...alerta, tipo: 'SENSOR_AVARIADO' }),
      'tipo de alerta em falta ou desconhecido',
    ],
    [
      'eventos/rota/gerada',
      JSON.stringify({ ...rota, operador_id: undefined }),
      'operador_id em falta ou inválido',
    ],
    [
      'eventos/rota/atualizada',
      JSON.stringify({ ...rota, operador_id: 1.5 }),
      'operador_id em falta ou inválido',
    ],
    [
      'eventos/recolha/registada',
      JSON.stringify({ ...recolha, operador_id: '12' }),
      'operador_id em falta ou inválido',
    ],
    [
      'eventos/recolha/registada',
      JSON.stringify({ ...recolha, operador_id: null }),
      'operador_id em falta ou inválido',
    ],
    ['eventos/rota/apagada', JSON.stringify(rota), 'Tópico desconhecido'],
  ])(
    'descarta e regista uma mensagem inválida em %s, e continua a entregar as válidas',
    async (topico, texto, erro) => {
      const avisos = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      const supervisor = await ligar(4, Role.SUPERVISOR);
      const operador = await ligar(12, Role.OPERADOR);

      gateway.entregar(topico, Buffer.from(texto));
      const seguinte = proximo(supervisor, 'nivel.atualizado');
      entregar('eventos/nivel/atualizado', nivel);

      expect(await seguinte).toEqual(nivel);
      await margem();
      expect(supervisor.recebidos).toEqual([
        { evento: 'nivel.atualizado', payload: nivel },
      ]);
      expect(operador.recebidos).toEqual([
        { evento: 'nivel.atualizado', payload: nivel },
      ]);
      expect(avisos).toHaveBeenCalledWith(
        JSON.stringify({ evento: 'mensagem_invalida', topico, erro }),
      );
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
    [
      // Without exp there is no moment to disconnect at, so the socket would loop on reconnects.
      'com token sem exp',
      {
        token: new JwtService({ secret: getJwtSecret() }).sign({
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

  it('recusa a ligação no handshake quando o utilizador está desativado', async () => {
    estaAtivoSpy.mockResolvedValueOnce(false);
    expect(await recusa({ token: token(12, Role.OPERADOR) })).toBe(
      'Token em falta, expirado ou inválido.',
    );
  });

  it('desliga de imediato os sockets do utilizador desativado, mantém os outros ligados e volta a permitir após reativação', async () => {
    estaAtivoSpy.mockRestore();
    utilizadorAtivo.definirEstado(12, true);
    utilizadorAtivo.definirEstado(4, true);

    const operador = await ligar(12, Role.OPERADOR);
    const supervisor = await ligar(4, Role.SUPERVISOR);

    const desconexao = new Promise<string>((resolve) =>
      operador.socket.once('disconnect', resolve),
    );

    entregar('eventos/utilizador/atualizado', {
      utilizador_id: 12,
      ativo: false,
    });

    expect(await desconexao).toBe('io server disconnect');
    expect(supervisor.socket.connected).toBe(true);

    // Reconexão subsequente do utilizador 12 falha no handshake
    expect(await recusa({ token: token(12, Role.OPERADOR) })).toBe(
      'Token em falta, expirado ou inválido.',
    );

    // Reativação volta a permitir a ligação
    entregar('eventos/utilizador/atualizado', {
      utilizador_id: 12,
      ativo: true,
    });
    const reconectado = await ligar(12, Role.OPERADOR);
    expect(reconectado.socket.connected).toBe(true);
  });

  it('desliga o socket quando o token expira', async () => {
    const socket = abrir({ token: token(4, Role.SUPERVISOR, 2) });
    await new Promise<void>((resolve) => socket.once('connect', resolve));
    const ligadoEm = Date.now();

    const motivo = await new Promise<string>((resolve) =>
      socket.once('disconnect', resolve),
    );

    expect(motivo).toBe('io server disconnect');
    // exp has 1 s resolution, so a 2 s token lasts between 1 and 2 s.
    expect(Date.now() - ligadoEm).toBeGreaterThanOrEqual(900);
  });
});
