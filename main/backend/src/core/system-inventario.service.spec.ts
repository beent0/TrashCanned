import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { SensorEstado, SensorTipo } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SystemInventarioService } from './system-inventario.service';

describe('SystemInventarioService', () => {
  let service: SystemInventarioService;
  let contentorMock: {
    count: jest.Mock;
    findMany: jest.Mock;
    findUnique: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
  };
  let sensorMock: {
    count: jest.Mock;
    findMany: jest.Mock;
    findUnique: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
  };
  let paragemMock: { count: jest.Mock };
  let calibracaoMock: { count: jest.Mock };

  beforeEach(() => {
    contentorMock = {
      count: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    };
    sensorMock = {
      count: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    };
    paragemMock = { count: jest.fn() };
    calibracaoMock = { count: jest.fn() };

    const tx = {
      contentor: contentorMock,
      sensor: sensorMock,
      paragem: paragemMock,
    };

    const prisma = {
      contentor: contentorMock,
      sensor: sensorMock,
      paragem: paragemMock,
      calibracao: calibracaoMock,
      $transaction: jest.fn((cb: (t: typeof tx) => unknown) => cb(tx)),
    } as unknown as PrismaService;

    service = new SystemInventarioService(prisma);
  });

  it('cria contentor com limiares por omissão 80/95 e mapeia para DTO', async () => {
    contentorMock.create.mockResolvedValue({
      id: 'CNT-MIR-005',
      zona: 'Miradouro de Santa Iria',
      latitude: 37.8396,
      longitude: -25.7942,
      capacidadeL: 800,
      limiarAviso: 80,
      limiarCritico: 95,
      ultimaRecolha: null,
      sensor: null,
    });

    const criado = await service.criarContentor({
      id: 'CNT-MIR-005',
      zona: 'Miradouro de Santa Iria',
      localizacao: [37.8396, -25.7942],
      capacidade_l: 800,
    });

    expect(criado).toEqual({
      id: 'CNT-MIR-005',
      zona: 'Miradouro de Santa Iria',
      localizacao: [37.8396, -25.7942],
      capacidade_l: 800,
      limiar_aviso: 80,
      limiar_critico: 95,
      ultima_recolha: null,
      sensor_id: null,
    });
  });

  it('rejeita contentor quando limiar_critico <= limiar_aviso (400)', async () => {
    await expect(
      service.criarContentor({
        id: 'CNT-1',
        zona: 'Zona A',
        localizacao: [37.7, -25.6],
        capacidade_l: 500,
        limiar_aviso: 90,
        limiar_critico: 85,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('devolve 409 ao criar contentor com ID duplicado', async () => {
    contentorMock.create.mockRejectedValue({ code: 'P2002' });

    await expect(
      service.criarContentor({
        id: 'Dumpster_01',
        zona: 'Zona A',
        localizacao: [37.7, -25.6],
        capacidade_l: 1000,
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('calcula dependências de contentor com rotas ativas e sensor', async () => {
    contentorMock.findUnique.mockResolvedValue({
      id: 'Dumpster_01',
      sensor: { id: 'SNS-SIM-001' },
      paragens: [{ rotaId: 18 }, { rotaId: 12 }, { rotaId: 18 }],
    });

    const deps = await service.obterDependenciasContentor('Dumpster_01');
    expect(deps).toEqual({
      contentor_id: 'Dumpster_01',
      sensor_id: 'SNS-SIM-001',
      rotas_ativas: [12, 18],
      pode_remover: false,
    });
  });

  it('remove contentor sem rotas/histórico e desassocia o sensor', async () => {
    contentorMock.findUnique.mockResolvedValue({
      id: 'Dumpster_01',
      sensor: { id: 'SNS-SIM-001' },
    });
    paragemMock.count.mockResolvedValue(0);

    const res = await service.removerContentor('Dumpster_01');

    expect(res).toEqual({ sensorIdDesassociado: 'SNS-SIM-001' });
    expect(sensorMock.update).toHaveBeenCalledWith({
      where: { id: 'SNS-SIM-001' },
      data: { contentorId: null },
    });
    expect(contentorMock.delete).toHaveBeenCalledWith({
      where: { id: 'Dumpster_01' },
    });
  });

  it('bloqueia remoção de contentor com histórico de paragens (409)', async () => {
    contentorMock.findUnique.mockResolvedValue({
      id: 'Dumpster_01',
      sensor: null,
    });
    paragemMock.count.mockResolvedValueOnce(0).mockResolvedValueOnce(3);

    await expect(service.removerContentor('Dumpster_01')).rejects.toThrow(
      ConflictException,
    );
    expect(contentorMock.delete).not.toHaveBeenCalled();
  });

  it('regista sensor associado a contentor livre e rejeita contentor já ocupado (409)', async () => {
    contentorMock.findUnique.mockResolvedValueOnce({
      id: 'Dumpster_01',
      sensor: null,
    });
    const agora = new Date('2026-12-07T10:00:00.000Z');
    sensorMock.create.mockResolvedValue({
      id: 'SNS-NEW-01',
      tipo: SensorTipo.VOLUME,
      contentorId: 'Dumpster_01',
      estado: SensorEstado.FUNCIONAL,
      ultimaCalibracao: null,
      associadoEm: agora,
    });

    const criado = await service.criarSensor({
      id: 'SNS-NEW-01',
      contentor_id: 'Dumpster_01',
    });
    expect(criado.contentor_id).toBe('Dumpster_01');
    expect(criado.associado_em).toBe('2026-12-07T10:00:00.000Z');

    contentorMock.findUnique.mockResolvedValueOnce({
      id: 'Dumpster_01',
      sensor: { id: 'SNS-NEW-01' },
    });
    await expect(
      service.criarSensor({ id: 'SNS-NEW-02', contentor_id: 'Dumpster_01' }),
    ).rejects.toThrow(ConflictException);
  });

  it('atualiza associado_em quando sensor muda de contentor', async () => {
    sensorMock.findUnique.mockResolvedValue({
      id: 'SNS-SIM-001',
      tipo: SensorTipo.VOLUME,
      contentorId: 'Dumpster_01',
      estado: SensorEstado.FUNCIONAL,
      ultimaCalibracao: null,
      associadoEm: new Date('2026-12-01T00:00:00.000Z'),
    });
    contentorMock.findUnique.mockResolvedValue({
      id: 'Dumpster_02',
      sensor: null,
    });
    sensorMock.update.mockImplementation(
      ({ data }: { data: { associadoEm?: Date } }) =>
        Promise.resolve({
          id: 'SNS-SIM-001',
          tipo: SensorTipo.VOLUME,
          contentorId: 'Dumpster_02',
          estado: SensorEstado.FUNCIONAL,
          ultimaCalibracao: null,
          associadoEm: data.associadoEm ?? null,
        }),
    );

    const res = await service.atualizarSensor('SNS-SIM-001', {
      contentor_id: 'Dumpster_02',
    });
    expect(res.contentorAnteriorId).toBe('Dumpster_01');
    expect(res.sensor.contentor_id).toBe('Dumpster_02');
    expect(res.sensor.associado_em).not.toBeNull();
  });

  it('devolve 404 ao consultar sensor inexistente', async () => {
    sensorMock.findUnique.mockResolvedValue(null);
    await expect(service.obterSensor('SNS-404')).rejects.toThrow(
      NotFoundException,
    );
  });
});
