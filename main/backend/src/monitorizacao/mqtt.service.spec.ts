import { ModuleRef } from '@nestjs/core';
import { connect } from 'mqtt';
import { MqttService } from './mqtt.service';
import { SincronizacaoContentores } from './sincronizacao-contentores';

jest.mock('mqtt', () => ({ connect: jest.fn() }));

const connectMock = connect as jest.MockedFunction<typeof connect>;

describe('MqttService', () => {
  const urlOriginal = process.env.MQTT_URL;
  let cliente: { on: jest.Mock; subscribe: jest.Mock; endAsync: jest.Mock };
  let servico: MqttService;

  beforeEach(() => {
    process.env.MQTT_URL = 'mqtt://broker:1883';
    cliente = {
      on: jest.fn(),
      subscribe: jest.fn(),
      endAsync: jest.fn().mockResolvedValue(undefined),
    };
    connectMock.mockReset().mockReturnValue(cliente as never);
    servico = new MqttService({ get: jest.fn() } as unknown as ModuleRef);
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
    new MqttService(modulo as unknown as ModuleRef).onModuleInit();

    const chamadas = cliente.on.mock.calls as [string, () => void][];
    const aoLigar = chamadas.find(([e]) => e === 'connect')![1];
    aoLigar();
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

  it('sem MQTT_URL não liga nem falha ao encerrar', async () => {
    delete process.env.MQTT_URL;

    servico.onModuleInit();
    await expect(servico.onApplicationShutdown()).resolves.toBeUndefined();

    expect(connectMock).not.toHaveBeenCalled();
    expect(cliente.endAsync).not.toHaveBeenCalled();
  });
});
