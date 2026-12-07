import { ModuleRef } from '@nestjs/core';
import { connect } from 'mqtt';
import { MqttService } from './mqtt.service';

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
    await servico.onModuleDestroy();

    expect(cliente.endAsync).toHaveBeenCalledWith(false, {
      properties: { sessionExpiryInterval: 0 },
    });
  });

  it('sem MQTT_URL não liga nem falha ao encerrar', async () => {
    delete process.env.MQTT_URL;

    servico.onModuleInit();
    await expect(servico.onModuleDestroy()).resolves.toBeUndefined();

    expect(connectMock).not.toHaveBeenCalled();
    expect(cliente.endAsync).not.toHaveBeenCalled();
  });
});
