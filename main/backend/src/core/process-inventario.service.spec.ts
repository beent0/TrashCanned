import { BadGatewayException } from '@nestjs/common';
import { SensorEstado, SensorTipo } from '@prisma/client';
import { CoreMqttService } from './core-mqtt.service';
import { ProcessInventarioService } from './process-inventario.service';

describe('ProcessInventarioService', () => {
  let service: ProcessInventarioService;
  let mqttMock: {
    gerarPasswordSensor: jest.Mock;
    registarClienteSensor: jest.Mock;
    revogarClienteSensor: jest.Mock;
    publicarContentorAtualizado: jest.Mock;
  };
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    mqttMock = {
      gerarPasswordSensor: jest.fn().mockReturnValue('secret-mqtt-pass-123'),
      registarClienteSensor: jest.fn().mockResolvedValue(undefined),
      revogarClienteSensor: jest.fn().mockResolvedValue(undefined),
      publicarContentorAtualizado: jest.fn().mockResolvedValue(undefined),
    };
    service = new ProcessInventarioService(
      mqttMock as unknown as CoreMqttService,
    );
    fetchSpy = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('cria contentor via System API e publica evento CRIADO', async () => {
    const contentor = {
      id: 'CNT-MIR-005',
      zona: 'Santa Iria',
      localizacao: [37.8396, -25.7942] as [number, number],
      capacidade_l: 800,
      limiar_aviso: 80,
      limiar_critico: 95,
      ultima_recolha: null,
      sensor_id: null,
    };

    fetchSpy.mockResolvedValue({
      ok: true,
      status: 201,
      json: () => Promise.resolve(contentor),
    });

    const res = await service.criarContentor({
      id: 'CNT-MIR-005',
      zona: 'Santa Iria',
      localizacao: [37.8396, -25.7942],
      capacidade_l: 800,
    });

    expect(res).toEqual(contentor);
    expect(mqttMock.publicarContentorAtualizado).toHaveBeenCalledWith({
      op: 'CRIADO',
      contentor_id: 'CNT-MIR-005',
      contentor,
      sensor_id: null,
      sensor_associado_em: null,
    });
  });

  it('regista sensor, cria cliente no Mosquitto, devolve mqtt_password uma vez e publica ALTERADO', async () => {
    const sensor = {
      id: 'SNS-MIR-005A',
      tipo: SensorTipo.VOLUME,
      contentor_id: 'CNT-MIR-005',
      estado: SensorEstado.FUNCIONAL,
      ultima_comunicacao: null,
      ultima_calibracao: null,
      associado_em: '2026-12-07T12:00:00.000Z',
    };
    const contentor = {
      id: 'CNT-MIR-005',
      zona: 'Santa Iria',
      localizacao: [37.8396, -25.7942] as [number, number],
      capacidade_l: 800,
      limiar_aviso: 80,
      limiar_critico: 95,
      ultima_recolha: null,
      sensor_id: 'SNS-MIR-005A',
    };

    fetchSpy
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: () => Promise.resolve(sensor),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(contentor),
      });

    const res = await service.criarSensor({
      id: 'SNS-MIR-005A',
      contentor_id: 'CNT-MIR-005',
    });

    expect(mqttMock.registarClienteSensor).toHaveBeenCalledWith(
      'SNS-MIR-005A',
      'secret-mqtt-pass-123',
    );
    expect(res.mqtt_password).toBe('secret-mqtt-pass-123');
    expect(mqttMock.publicarContentorAtualizado).toHaveBeenCalledWith({
      op: 'ALTERADO',
      contentor_id: 'CNT-MIR-005',
      contentor,
      sensor_id: 'SNS-MIR-005A',
      sensor_associado_em: '2026-12-07T12:00:00.000Z',
    });
  });

  it('faz rollback do sensor na System API se falhar o registo no Mosquitto dynsec', async () => {
    const sensor = {
      id: 'SNS-FAIL-01',
      tipo: SensorTipo.VOLUME,
      contentor_id: null,
      estado: SensorEstado.FUNCIONAL,
      ultima_comunicacao: null,
      ultima_calibracao: null,
      associado_em: null,
    };

    fetchSpy
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: () => Promise.resolve(sensor),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 204,
      });

    mqttMock.registarClienteSensor.mockRejectedValueOnce(
      new Error('dynsec timeout'),
    );

    await expect(service.criarSensor({ id: 'SNS-FAIL-01' })).rejects.toThrow(
      BadGatewayException,
    );

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const [deleteUrl, deleteInit] = fetchSpy.mock.calls[1] as [
      string,
      RequestInit,
    ];
    expect(deleteUrl).toContain('/api/v1/system/sensores/SNS-FAIL-01');
    expect(deleteInit.method).toBe('DELETE');
  });

  it('remove sensor, revoga cliente MQTT e atualiza contentor anteriormente associado', async () => {
    const sensorAnterior = {
      id: 'SNS-MIR-005A',
      tipo: SensorTipo.VOLUME,
      contentor_id: 'CNT-MIR-005',
      estado: SensorEstado.FUNCIONAL,
      ultima_comunicacao: null,
      ultima_calibracao: null,
      associado_em: '2026-12-07T12:00:00.000Z',
    };
    const contentorSemSensor = {
      id: 'CNT-MIR-005',
      zona: 'Santa Iria',
      localizacao: [37.8396, -25.7942] as [number, number],
      capacidade_l: 800,
      limiar_aviso: 80,
      limiar_critico: 95,
      ultima_recolha: null,
      sensor_id: null,
    };

    fetchSpy
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(sensorAnterior),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 204,
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(contentorSemSensor),
      });

    await service.removerSensor('SNS-MIR-005A');

    expect(mqttMock.revogarClienteSensor).toHaveBeenCalledWith('SNS-MIR-005A');
    expect(mqttMock.publicarContentorAtualizado).toHaveBeenCalledWith({
      op: 'ALTERADO',
      contentor_id: 'CNT-MIR-005',
      contentor: contentorSemSensor,
      sensor_id: null,
      sensor_associado_em: null,
    });
  });

  it('altera contentor com sensor e publica o associado_em do sensor', async () => {
    const contentor = {
      id: 'CNT-MIR-005',
      zona: 'Santa Iria',
      localizacao: [37.8396, -25.7942] as [number, number],
      capacidade_l: 800,
      limiar_aviso: 70,
      limiar_critico: 95,
      ultima_recolha: null,
      sensor_id: 'SNS-MIR-005A',
    };
    const sensor = {
      id: 'SNS-MIR-005A',
      associado_em: '2026-12-07T12:00:00.000Z',
    };
    fetchSpy
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(contentor),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(sensor),
      });

    await service.atualizarContentor('CNT-MIR-005', { limiar_aviso: 70 });

    expect(mqttMock.publicarContentorAtualizado).toHaveBeenCalledWith({
      op: 'ALTERADO',
      contentor_id: 'CNT-MIR-005',
      contentor,
      sensor_id: 'SNS-MIR-005A',
      sensor_associado_em: '2026-12-07T12:00:00.000Z',
    });
  });

  describe('criarCalibracao', () => {
    const entrada = {
      data: '2026-12-08T10:00:00.000Z',
      leitura_referencia: 50,
      correcao_pp: 1.5,
      novo_estado: SensorEstado.FUNCIONAL,
      tecnico_id: 15,
    };
    const calibracao = {
      id: 1,
      sensor_id: 'SNS-MIR-005A',
      tecnico_nome: 'Técnico',
      observacoes: null,
      ...entrada,
    };
    const sensor = (contentorId: string | null) => ({
      id: 'SNS-MIR-005A',
      contentor_id: contentorId,
    });
    const ok = (corpo: unknown, status = 200) => ({
      ok: true,
      status,
      json: () => Promise.resolve(corpo),
    });

    it('publica a correção ao contentor do sensor sem op nem contentor', async () => {
      fetchSpy
        .mockResolvedValueOnce(ok(calibracao, 201))
        .mockResolvedValueOnce(ok(sensor('CNT-MIR-005')));

      const res = await service.criarCalibracao('SNS-MIR-005A', entrada);

      expect(res).toEqual(calibracao);
      const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(url).toContain('/system/sensores/SNS-MIR-005A/calibracoes');
      expect(init.method).toBe('POST');
      expect(JSON.parse(init.body as string)).toEqual(entrada);
      expect(mqttMock.publicarContentorAtualizado).toHaveBeenCalledWith({
        contentor_id: 'CNT-MIR-005',
        sensor_id: 'SNS-MIR-005A',
        correcao_pp: 1.5,
      });
    });

    it('não publica nada se o sensor não tem contentor', async () => {
      fetchSpy
        .mockResolvedValueOnce(ok(calibracao, 201))
        .mockResolvedValueOnce(ok(sensor(null)));

      await service.criarCalibracao('SNS-MIR-005A', entrada);

      expect(mqttMock.publicarContentorAtualizado).not.toHaveBeenCalled();
    });

    it('devolve a calibração guardada mesmo se a publicação falhar (evita duplicados ao repetir)', async () => {
      fetchSpy
        .mockResolvedValueOnce(ok(calibracao, 201))
        .mockResolvedValueOnce(ok(sensor('CNT-MIR-005')));
      mqttMock.publicarContentorAtualizado.mockRejectedValueOnce(
        new Error('broker em baixo'),
      );

      await expect(
        service.criarCalibracao('SNS-MIR-005A', entrada),
      ).resolves.toEqual(calibracao);
    });

    it('propaga o erro da System API e não publica', async () => {
      fetchSpy.mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: () => Promise.resolve({ message: 'Campo data inválido.' }),
      });

      await expect(
        service.criarCalibracao('SNS-MIR-005A', entrada),
      ).rejects.toMatchObject({ status: 400 });
      expect(mqttMock.publicarContentorAtualizado).not.toHaveBeenCalled();
    });
  });
});
