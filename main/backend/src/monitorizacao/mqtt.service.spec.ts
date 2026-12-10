import { ModuleRef } from '@nestjs/core';
import { connect } from 'mqtt';
import { MqttService } from './mqtt.service';
import { IngestaoLeituras } from './ingestao-leituras';
import { VerificacaoBaseDados } from '../prisma/verificacao-base-dados';
import { SincronizacaoContentores } from './sincronizacao-contentores';

jest.mock('mqtt', () => ({ connect: jest.fn() }));

const connectMock = connect as jest.MockedFunction<typeof connect>;

describe('MqttService', () => {
  const urlOriginal = process.env.MQTT_URL;
  let cliente: {
    connected: boolean;
    stream: { destroy: jest.Mock };
    on: jest.Mock;
    subscribe: jest.Mock;
    unsubscribeAsync: jest.Mock;
    endAsync: jest.Mock;
  };
  let servico: MqttService;
  let baseDados: { verificar: jest.Mock };

  beforeEach(() => {
    process.env.MQTT_URL = 'mqtt://broker:1883';
    cliente = {
      connected: true,
      stream: { destroy: jest.fn() },
      on: jest.fn(),
      subscribe: jest.fn(),
      unsubscribeAsync: jest.fn().mockResolvedValue(undefined),
      endAsync: jest.fn().mockResolvedValue(undefined),
    };
    connectMock.mockReset().mockReturnValue(cliente as never);
    baseDados = { verificar: jest.fn().mockResolvedValue(undefined) };
    servico = new MqttService(
      { get: jest.fn() } as unknown as ModuleRef,
      baseDados as unknown as VerificacaoBaseDados,
    );
  });

  afterEach(() => {
    process.env.MQTT_URL = urlOriginal;
  });

  it('liga com sessão persistente que expira em 5 minutos', () => {
    servico.onModuleInit();

    expect(connectMock).toHaveBeenCalledWith(
      'mqtt://broker:1883',
      expect.objectContaining({
        clean: false,
        properties: { sessionExpiryInterval: 300 },
      }),
    );
  });

  it('apaga a sessão no broker ao encerrar, para sair logo do grupo $share', async () => {
    servico.onModuleInit();
    await servico.onApplicationShutdown();

    expect(cliente.endAsync).toHaveBeenCalledWith(false, {
      properties: { sessionExpiryInterval: 0 },
    });
  });

  it('subscreve os eventos de contentor e encaminha-os para a sincronização, confirmando só depois', async () => {
    const processarContentor = jest.fn().mockResolvedValue(undefined);
    const modulo = {
      get: jest.fn((tipo: unknown) =>
        tipo === SincronizacaoContentores ? { processarContentor } : {},
      ),
    };
    new MqttService(
      modulo as unknown as ModuleRef,
      baseDados as unknown as VerificacaoBaseDados,
    ).onModuleInit();

    const chamadas = cliente.on.mock.calls as [string, () => void][];
    const aoLigar = chamadas.find(([e]) => e === 'connect')![1];
    aoLigar();
    await new Promise((r) => setImmediate(r));
    expect(cliente.subscribe).toHaveBeenCalledWith(
      expect.arrayContaining(['$share/monitorizacao/eventos/contentor/#']),
      { qos: 1 },
      expect.any(Function),
    );

    const { customHandleAcks } = connectMock.mock.calls[0][1] as unknown as {
      customHandleAcks: (...a: unknown[]) => void;
    };
    const done = jest.fn();
    const mensagem = Buffer.from('{}');
    customHandleAcks('eventos/contentor/atualizado', mensagem, {}, done);

    expect(processarContentor).toHaveBeenCalledWith(
      'eventos/contentor/atualizado',
      mensagem,
    );
    await Promise.resolve();
    expect(done).toHaveBeenCalledWith(0);
  });

  it('ao encerrar deixa as subscrições partilhadas antes de terminar a sessão', async () => {
    const ordem: string[] = [];
    cliente.unsubscribeAsync.mockImplementation(() => {
      ordem.push('unsubscribe');
      return Promise.resolve();
    });
    cliente.endAsync.mockImplementation(() => {
      ordem.push('end');
      return Promise.resolve();
    });

    servico.onModuleInit();
    await servico.onApplicationShutdown();

    expect(cliente.unsubscribeAsync).toHaveBeenCalledWith([
      '$share/monitorizacao/sensores/+/leitura',
      '$share/monitorizacao/eventos/recolha/registada',
      '$share/monitorizacao/eventos/contentor/#',
    ]);
    expect(ordem).toEqual(['unsubscribe', 'end']);
  });

  it('ao encerrar espera pela leitura em processamento e confirma-a antes de terminar a sessão', async () => {
    let terminarLeitura!: () => void;
    const processarLeitura = jest.fn(
      () => new Promise<void>((r) => (terminarLeitura = r)),
    );
    const modulo = {
      get: jest.fn((tipo: unknown) =>
        tipo === IngestaoLeituras ? { processarLeitura } : {},
      ),
    };
    const comLeitura = new MqttService(
      modulo as unknown as ModuleRef,
      baseDados as unknown as VerificacaoBaseDados,
    );
    comLeitura.onModuleInit();
    const { customHandleAcks } = connectMock.mock.calls[0][1] as unknown as {
      customHandleAcks: (...a: unknown[]) => void;
    };
    const ordem: string[] = [];
    const done = jest.fn(() => ordem.push('puback'));
    cliente.endAsync.mockImplementation(() => {
      ordem.push('end');
      return Promise.resolve();
    });
    customHandleAcks('sensores/s1/leitura', Buffer.from('{}'), {}, done);

    const encerramento = comLeitura.onApplicationShutdown();
    await new Promise((r) => setImmediate(r));
    expect(cliente.endAsync).not.toHaveBeenCalled();

    terminarLeitura();
    await encerramento;
    expect(ordem).toEqual(['puback', 'end']);
  });

  it('ao encerrar desiste de uma leitura pendurada ao fim de 10 s e termina a sessão', async () => {
    jest.useFakeTimers();
    try {
      const processarLeitura = jest.fn(() => new Promise<void>(() => {}));
      const modulo = {
        get: jest.fn((tipo: unknown) =>
          tipo === IngestaoLeituras ? { processarLeitura } : {},
        ),
      };
      const comLeitura = new MqttService(
        modulo as unknown as ModuleRef,
        baseDados as unknown as VerificacaoBaseDados,
      );
      comLeitura.onModuleInit();
      const { customHandleAcks } = connectMock.mock.calls[0][1] as unknown as {
        customHandleAcks: (...a: unknown[]) => void;
      };
      customHandleAcks('sensores/s1/leitura', Buffer.from('{}'), {}, jest.fn());

      const encerramento = comLeitura.onApplicationShutdown();
      await jest.advanceTimersByTimeAsync(9_900);
      expect(cliente.endAsync).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(200);
      await encerramento;
      expect(cliente.endAsync).toHaveBeenCalledWith(false, {
        properties: { sessionExpiryInterval: 0 },
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('com o broker em baixo ao encerrar não espera por ele: não deixa as subscrições e força o fim', async () => {
    cliente.connected = false;

    servico.onModuleInit();
    await servico.onApplicationShutdown();

    expect(cliente.unsubscribeAsync).not.toHaveBeenCalled();
    expect(cliente.endAsync).toHaveBeenCalledWith(true, {
      properties: { sessionExpiryInterval: 0 },
    });
  });

  it('uma religação durante o encerramento não volta a entrar nos grupos $share', async () => {
    servico.onModuleInit();
    const chamadas = cliente.on.mock.calls as [string, () => void][];
    const aoLigar = chamadas.find(([e]) => e === 'connect')![1];

    const encerramento = servico.onApplicationShutdown();
    aoLigar();
    await encerramento;

    expect(cliente.subscribe).not.toHaveBeenCalled();
  });

  it('ao encerrar também espera por uma leitura que chega depois de começar a espera', async () => {
    const terminar: (() => void)[] = [];
    const processarLeitura = jest.fn(
      () => new Promise<void>((r) => terminar.push(r)),
    );
    const modulo = {
      get: jest.fn((tipo: unknown) =>
        tipo === IngestaoLeituras ? { processarLeitura } : {},
      ),
    };
    const comLeitura = new MqttService(
      modulo as unknown as ModuleRef,
      baseDados as unknown as VerificacaoBaseDados,
    );
    comLeitura.onModuleInit();
    const { customHandleAcks } = connectMock.mock.calls[0][1] as unknown as {
      customHandleAcks: (...a: unknown[]) => void;
    };
    const ordem: string[] = [];
    cliente.endAsync.mockImplementation(() => {
      ordem.push('end');
      return Promise.resolve();
    });
    customHandleAcks('sensores/s1/leitura', Buffer.from('{}'), {}, () =>
      ordem.push('puback s1'),
    );

    const encerramento = comLeitura.onApplicationShutdown();
    await new Promise((r) => setImmediate(r));
    // Delivered by the broker before it handled the unsubscribe.
    customHandleAcks('sensores/s2/leitura', Buffer.from('{}'), {}, () =>
      ordem.push('puback s2'),
    );
    terminar[0]();
    await new Promise((r) => setImmediate(r));
    expect(cliente.endAsync).not.toHaveBeenCalled();

    terminar[1]();
    await encerramento;
    expect(ordem).toEqual(['puback s1', 'puback s2', 'end']);
  });

  it('só entra nos grupos $share depois de a base de dados responder, tentando de novo a cada 2 s', async () => {
    jest.useFakeTimers();
    try {
      baseDados.verificar
        .mockRejectedValueOnce(new Error('connection refused'))
        .mockResolvedValue([]);
      servico.onModuleInit();
      const chamadas = cliente.on.mock.calls as [string, () => void][];
      chamadas.find(([e]) => e === 'connect')![1]();

      await jest.advanceTimersByTimeAsync(1_900);
      expect(cliente.subscribe).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(200);
      expect(cliente.subscribe).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('com um broker que parece ligado mas não responde, o encerramento desiste ao fim de 2 s por passo e força o fim', async () => {
    jest.useFakeTimers();
    try {
      cliente.unsubscribeAsync.mockReturnValue(new Promise(() => {}));
      cliente.endAsync
        .mockReturnValueOnce(new Promise(() => {}))
        .mockResolvedValue(undefined);
      servico.onModuleInit();

      let terminou = false;
      void servico.onApplicationShutdown().then(() => (terminou = true));
      await jest.advanceTimersByTimeAsync(4_100);

      expect(terminou).toBe(true);
      // mqtt.js ignores a second end() once disconnecting: only destroying the socket really forces it.
      expect(cliente.stream.destroy).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('várias ligações durante uma verificação da base de dados não abrem verificações em paralelo', async () => {
    let responder!: () => void;
    baseDados.verificar.mockReturnValue(
      new Promise<void>((r) => (responder = r)),
    );
    servico.onModuleInit();
    const aoLigar = (cliente.on.mock.calls as [string, () => void][]).find(
      ([e]) => e === 'connect',
    )![1];

    aoLigar();
    aoLigar();
    responder();
    await new Promise((r) => setImmediate(r));

    expect(baseDados.verificar).toHaveBeenCalledTimes(1);
    expect(cliente.subscribe).toHaveBeenCalledTimes(1);
  });

  it('com o broker em baixo no SIGTERM, uma religação durante a espera deixa os grupos $share da sessão retomada', async () => {
    let terminarLeitura!: () => void;
    const processarLeitura = jest.fn(
      () => new Promise<void>((r) => (terminarLeitura = r)),
    );
    const modulo = {
      get: jest.fn((tipo: unknown) =>
        tipo === IngestaoLeituras ? { processarLeitura } : {},
      ),
    };
    const comLeitura = new MqttService(
      modulo as unknown as ModuleRef,
      baseDados as unknown as VerificacaoBaseDados,
    );
    comLeitura.onModuleInit();
    const { customHandleAcks } = connectMock.mock.calls[0][1] as unknown as {
      customHandleAcks: (...a: unknown[]) => void;
    };
    customHandleAcks('sensores/s1/leitura', Buffer.from('{}'), {}, jest.fn());
    const aoLigar = (cliente.on.mock.calls as [string, () => void][]).find(
      ([e]) => e === 'connect',
    )![1];

    cliente.connected = false;
    const encerramento = comLeitura.onApplicationShutdown();
    await new Promise((r) => setImmediate(r));
    expect(cliente.unsubscribeAsync).not.toHaveBeenCalled();

    // The broker comes back while the drain waits: the persisted session still holds the $share subscriptions.
    cliente.connected = true;
    aoLigar();
    expect(cliente.unsubscribeAsync).toHaveBeenCalledWith([
      '$share/monitorizacao/sensores/+/leitura',
      '$share/monitorizacao/eventos/recolha/registada',
      '$share/monitorizacao/eventos/contentor/#',
    ]);

    terminarLeitura();
    await encerramento;
  });

  it('sem MQTT_URL não liga nem falha ao encerrar', async () => {
    delete process.env.MQTT_URL;

    servico.onModuleInit();
    await expect(servico.onApplicationShutdown()).resolves.toBeUndefined();

    expect(connectMock).not.toHaveBeenCalled();
    expect(cliente.endAsync).not.toHaveBeenCalled();
  });
});
