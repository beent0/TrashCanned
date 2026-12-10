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
      // A new sensor has no calibration yet.
      correcao_pp: 0,
    });
    // No calibration read: a failure there would lose the one-time mqtt_password.
    expect(fetchSpy).toHaveBeenCalledTimes(2);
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

  describe('removerSensor: revogar → apagar na System → publicar (KAN-99)', () => {
    const sensor = {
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

    // Ordem de todas as chamadas à System e ao MQTT.
    let chamadas: string[];
    let respostaDelete: {
      ok: boolean;
      status: number;
      json?: () => Promise<unknown>;
    };

    beforeEach(() => {
      chamadas = [];
      respostaDelete = { ok: true, status: 204 };
      fetchSpy.mockImplementation((url: string, init?: RequestInit) => {
        const metodo = init?.method ?? 'GET';
        chamadas.push(`${metodo} ${new URL(url).pathname}`);
        if (metodo === 'DELETE') return Promise.resolve(respostaDelete);
        const corpo = url.includes('/sensores/') ? sensor : contentorSemSensor;
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve(corpo),
        });
      });
      mqttMock.revogarClienteSensor.mockImplementation(() => {
        chamadas.push('revogar');
        return Promise.resolve();
      });
      mqttMock.publicarContentorAtualizado.mockImplementation(() => {
        chamadas.push('publicar');
        return Promise.resolve();
      });
    });

    const apagouNaSystem = () => chamadas.some((c) => c.startsWith('DELETE'));

    it('revogação falhada responde 502 sem apagar nem publicar, para se poder repetir', async () => {
      mqttMock.revogarClienteSensor.mockRejectedValue(
        new Error('dynsec timeout'),
      );

      await expect(service.removerSensor(sensor.id)).rejects.toMatchObject({
        status: 502,
        message:
          'Falhou a revogação das credenciais no broker MQTT; o sensor não foi removido.',
      });
      expect(apagouNaSystem()).toBe(false);
      expect(mqttMock.publicarContentorAtualizado).not.toHaveBeenCalled();
    });

    it('falha ao apagar na System passa o erro da System e não publica', async () => {
      respostaDelete = {
        ok: false,
        status: 503,
        json: () => Promise.resolve({ message: 'System indisponível.' }),
      };

      await expect(service.removerSensor(sensor.id)).rejects.toMatchObject({
        status: 503,
        message: 'System indisponível.',
      });
      expect(chamadas).toEqual([
        `GET /api/v1/system/sensores/${sensor.id}`,
        'revogar',
        `DELETE /api/v1/system/sensores/${sensor.id}`,
      ]);
    });

    it('publicação falhada responde 502 a dizer que só falta atualizar a monitorização', async () => {
      mqttMock.publicarContentorAtualizado.mockRejectedValue(
        new Error('broker indisponível'),
      );

      await expect(service.removerSensor(sensor.id)).rejects.toMatchObject({
        status: 502,
        message:
          'Sensor removido, mas falhou a atualização do contentor na monitorização.',
      });
      expect(mqttMock.revogarClienteSensor).toHaveBeenCalledWith(sensor.id);
      expect(apagouNaSystem()).toBe(true);
    });

    it('remove sensor: revoga, apaga na System e só depois publica o contentor sem sensor', async () => {
      await service.removerSensor(sensor.id);

      expect(chamadas).toEqual([
        `GET /api/v1/system/sensores/${sensor.id}`,
        'revogar',
        `DELETE /api/v1/system/sensores/${sensor.id}`,
        `GET /api/v1/system/contentores/${sensor.contentor_id}`,
        'publicar',
      ]);
      expect(mqttMock.publicarContentorAtualizado).toHaveBeenCalledWith({
        op: 'ALTERADO',
        contentor_id: 'CNT-MIR-005',
        contentor: contentorSemSensor,
        sensor_id: null,
        sensor_associado_em: null,
      });
    });

    it('remove sensor sem contentor: revoga e apaga, sem publicar', async () => {
      fetchSpy.mockImplementationOnce((url: string) => {
        chamadas.push(`GET ${new URL(url).pathname}`);
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...sensor, contentor_id: null }),
        });
      });

      await service.removerSensor(sensor.id);

      expect(chamadas).toEqual([
        `GET /api/v1/system/sensores/${sensor.id}`,
        'revogar',
        `DELETE /api/v1/system/sensores/${sensor.id}`,
      ]);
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

  describe('correção do sensor ao associar a um contentor (KAN-108)', () => {
    const contentor = (id: string, sensorId: string | null) => ({
      id,
      zona: 'Santa Iria',
      localizacao: [37.8396, -25.7942] as [number, number],
      capacidade_l: 800,
      limiar_aviso: 80,
      limiar_critico: 95,
      ultima_recolha: null,
      sensor_id: sensorId,
    });
    const sensor = (contentorId: string | null) => ({
      id: 'SNS-MIR-005A',
      tipo: SensorTipo.VOLUME,
      contentor_id: contentorId,
      estado: SensorEstado.FUNCIONAL,
      ultima_comunicacao: null,
      ultima_calibracao: '2026-12-08T10:00:00.000Z',
      associado_em: contentorId ? '2026-12-09T09:00:00.000Z' : null,
    });
    // As System returns them: newest calibration date first.
    const calibracoes = [
      {
        id: 2,
        sensor_id: 'SNS-MIR-005A',
        data: '2026-12-08T10:00:00.000Z',
        correcao_pp: -3.5,
      },
      {
        id: 1,
        sensor_id: 'SNS-MIR-005A',
        data: '2026-12-01T10:00:00.000Z',
        correcao_pp: 2,
      },
    ];

    // Answers System by "METHOD path"; an unknown route fails the test.
    const system = (rotas: Record<string, unknown>) =>
      fetchSpy.mockImplementation((url: string, init?: RequestInit) => {
        const caminho = new URL(url).pathname.replace('/api/v1/system', '');
        const chave = `${init?.method ?? 'GET'} ${caminho}`;
        if (!(chave in rotas)) throw new Error(`rota não simulada: ${chave}`);
        const corpo = rotas[chave];
        if (corpo instanceof Error) {
          return Promise.resolve({
            ok: false,
            status: 500,
            json: () => Promise.resolve({ message: corpo.message }),
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve(corpo),
        });
      });

    it('associar um sensor livre já calibrado publica a correção da última calibração', async () => {
      system({
        'GET /sensores/SNS-MIR-005A': sensor(null),
        'PATCH /sensores/SNS-MIR-005A': sensor('CNT-MIR-005'),
        'GET /contentores/CNT-MIR-005': contentor(
          'CNT-MIR-005',
          'SNS-MIR-005A',
        ),
        'GET /sensores/SNS-MIR-005A/calibracoes': calibracoes,
      });

      await service.atualizarSensor('SNS-MIR-005A', {
        contentor_id: 'CNT-MIR-005',
      });

      expect(mqttMock.publicarContentorAtualizado).toHaveBeenCalledWith({
        op: 'ALTERADO',
        contentor_id: 'CNT-MIR-005',
        contentor: contentor('CNT-MIR-005', 'SNS-MIR-005A'),
        sensor_id: 'SNS-MIR-005A',
        sensor_associado_em: '2026-12-09T09:00:00.000Z',
        correcao_pp: -3.5,
      });
    });

    it('associar um sensor nunca calibrado publica correção 0, sem herdar a do sensor anterior', async () => {
      system({
        'GET /sensores/SNS-MIR-005A': sensor(null),
        'PATCH /sensores/SNS-MIR-005A': sensor('CNT-MIR-005'),
        'GET /contentores/CNT-MIR-005': contentor(
          'CNT-MIR-005',
          'SNS-MIR-005A',
        ),
        'GET /sensores/SNS-MIR-005A/calibracoes': [],
      });

      await service.atualizarSensor('SNS-MIR-005A', {
        contentor_id: 'CNT-MIR-005',
      });

      expect(mqttMock.publicarContentorAtualizado).toHaveBeenCalledWith(
        expect.objectContaining({
          contentor_id: 'CNT-MIR-005',
          sensor_id: 'SNS-MIR-005A',
          correcao_pp: 0,
        }),
      );
    });

    it('editar um contentor com sensor volta a publicar o associado_em e a correção do sensor', async () => {
      system({
        'PATCH /contentores/CNT-MIR-005': contentor(
          'CNT-MIR-005',
          'SNS-MIR-005A',
        ),
        'GET /sensores/SNS-MIR-005A': sensor('CNT-MIR-005'),
        'GET /sensores/SNS-MIR-005A/calibracoes': calibracoes,
      });

      await service.atualizarContentor('CNT-MIR-005', { limiar_aviso: 70 });

      expect(mqttMock.publicarContentorAtualizado).toHaveBeenCalledWith({
        op: 'ALTERADO',
        contentor_id: 'CNT-MIR-005',
        contentor: contentor('CNT-MIR-005', 'SNS-MIR-005A'),
        sensor_id: 'SNS-MIR-005A',
        sensor_associado_em: '2026-12-09T09:00:00.000Z',
        correcao_pp: -3.5,
      });
    });

    it('mover um sensor calibrado leva a correção para o novo contentor e liberta o antigo sem correção', async () => {
      system({
        'GET /sensores/SNS-MIR-005A': sensor('CNT-MIR-005'),
        'PATCH /sensores/SNS-MIR-005A': sensor('CNT-MIR-006'),
        'GET /contentores/CNT-MIR-005': contentor('CNT-MIR-005', null),
        'GET /contentores/CNT-MIR-006': contentor(
          'CNT-MIR-006',
          'SNS-MIR-005A',
        ),
        'GET /sensores/SNS-MIR-005A/calibracoes': calibracoes,
      });

      await service.atualizarSensor('SNS-MIR-005A', {
        contentor_id: 'CNT-MIR-006',
      });

      expect(mqttMock.publicarContentorAtualizado.mock.calls).toEqual([
        [
          {
            op: 'ALTERADO',
            contentor_id: 'CNT-MIR-005',
            contentor: contentor('CNT-MIR-005', null),
            sensor_id: null,
            sensor_associado_em: null,
          },
        ],
        [
          {
            op: 'ALTERADO',
            contentor_id: 'CNT-MIR-006',
            contentor: contentor('CNT-MIR-006', 'SNS-MIR-005A'),
            sensor_id: 'SNS-MIR-005A',
            sensor_associado_em: '2026-12-09T09:00:00.000Z',
            correcao_pp: -3.5,
          },
        ],
      ]);
    });

    it('se a leitura das calibrações falhar, devolve o erro e não publica sem correção', async () => {
      system({
        'GET /sensores/SNS-MIR-005A': sensor(null),
        'PATCH /sensores/SNS-MIR-005A': sensor('CNT-MIR-005'),
        'GET /contentores/CNT-MIR-005': contentor(
          'CNT-MIR-005',
          'SNS-MIR-005A',
        ),
        'GET /sensores/SNS-MIR-005A/calibracoes': new Error('System em baixo'),
      });

      await expect(
        service.atualizarSensor('SNS-MIR-005A', {
          contentor_id: 'CNT-MIR-005',
        }),
      ).rejects.toMatchObject({ status: 500 });
      expect(mqttMock.publicarContentorAtualizado).not.toHaveBeenCalled();
    });
  });
});
