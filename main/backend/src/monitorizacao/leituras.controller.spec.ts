import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { LeiturasController } from './leituras.controller';

describe('LeiturasController', () => {
  const linha = {
    id: 7n,
    sensorId: 'SNS-SIM-001',
    contentorId: 'Dumpster_01',
    nivelMedido: new Prisma.Decimal('94.20'),
    nivelEnchimento: new Prisma.Decimal('96.70'),
    dataHora: new Date('2026-06-01T10:00:00Z'),
  };
  let findMany: jest.Mock;
  let count: jest.Mock;
  let controller: LeiturasController;

  beforeEach(async () => {
    findMany = jest.fn().mockResolvedValue([linha]);
    count = jest.fn().mockResolvedValue(45);
    const modulo = await Test.createTestingModule({
      controllers: [LeiturasController],
      providers: [
        { provide: PrismaService, useValue: { leitura: { findMany, count } } },
      ],
    }).compile();
    controller = modulo.get(LeiturasController);
  });

  it('devolve o envelope paginado com os campos em snake_case', async () => {
    expect(await controller.listar({})).toEqual({
      total: 45,
      page: 1,
      limit: 20,
      items: [
        {
          id: 7,
          sensor_id: 'SNS-SIM-001',
          contentor_id: 'Dumpster_01',
          nivel_medido: 94.2,
          nivel_enchimento: 96.7,
          data_hora: '2026-06-01T10:00:00.000Z',
        },
      ],
    });
    expect(findMany).toHaveBeenCalledWith({
      where: {},
      orderBy: { dataHora: 'desc' },
      skip: 0,
      take: 20,
    });
  });

  it('aplica filtros e paginação', async () => {
    await controller.listar({
      sensor_id: 'SNS-SIM-001',
      contentor_id: 'Dumpster_01',
      data_inicio: '2026-06-01T00:00:00Z',
      data_fim: '2026-06-02T00:00:00Z',
      page: '3',
      limit: '10',
    });
    const where = {
      sensorId: 'SNS-SIM-001',
      contentorId: 'Dumpster_01',
      dataHora: {
        gte: new Date('2026-06-01T00:00:00Z'),
        lte: new Date('2026-06-02T00:00:00Z'),
      },
    };
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where, skip: 20, take: 10 }),
    );
    expect(count).toHaveBeenCalledWith({ where });
  });

  it.each([
    { data_inicio: 'ontem' },
    { data_fim: '2026-13-45' },
    { data_inicio: '2026-02-31T00:00:00Z' },
    { data_fim: '2026-01-01T24:00:00Z' },
    { data_inicio: 'Dec 5 2026' },
    { page: '0' },
    { page: 'x' },
    { limit: '0' },
    { limit: '101' },
    { limit: '1.5' },
  ])('rejeita %j com 400', async (query) => {
    await expect(controller.listar(query)).rejects.toThrow(BadRequestException);
    expect(findMany).not.toHaveBeenCalled();
  });
});
