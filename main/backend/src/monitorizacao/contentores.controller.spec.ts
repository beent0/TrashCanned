import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ContentoresController } from './contentores.controller';

function copia(id: string, nivel: string | null, extra = {}) {
  return {
    contentorId: id,
    sensorId: `SNS-${id}`,
    zona: 'Ponta Delgada',
    latitude: new Prisma.Decimal('37.7396120'),
    longitude: new Prisma.Decimal('-25.6687390'),
    limiarAviso: new Prisma.Decimal('80.00'),
    limiarCritico: new Prisma.Decimal('95.00'),
    nivelAtual: new Prisma.Decimal(nivel ?? '0'),
    ultimaComunicacao: nivel === null ? null : new Date('2026-12-07T10:00:00Z'),
    ultimaRecolha: null,
    ...extra,
  };
}

describe('ContentoresController (Monitorização)', () => {
  let findMany: jest.Mock;
  let controller: ContentoresController;

  beforeEach(async () => {
    findMany = jest.fn();
    const modulo = await Test.createTestingModule({
      controllers: [ContentoresController],
      providers: [
        {
          provide: PrismaService,
          useValue: { copiaContentor: { findMany } },
        },
      ],
    }).compile();
    controller = modulo.get(ContentoresController);
  });

  it('devolve cada contentor da cópia com o nível e o estado em snake_case', async () => {
    findMany.mockResolvedValue([
      copia('Dumpster_01', '57.00', {
        ultimaRecolha: new Date('2026-12-06T08:00:00Z'),
      }),
    ]);

    expect(await controller.listar({})).toEqual([
      {
        id: 'Dumpster_01',
        zona: 'Ponta Delgada',
        localizacao: [37.739612, -25.668739],
        limiar_aviso: 80,
        limiar_critico: 95,
        ultima_recolha: '2026-12-06T08:00:00.000Z',
        sensor_id: 'SNS-Dumpster_01',
        nivel_atual: 57,
        nivel_estado: 'NORMAL',
      },
    ]);
  });

  it.each([
    ['79.99', 'NORMAL'],
    ['80.00', 'AVISO'],
    ['94.99', 'AVISO'],
    ['95.00', 'CRITICO'],
    ['100.00', 'CRITICO'],
  ])('com nível %s o estado é %s', async (nivel, estado) => {
    findMany.mockResolvedValue([copia('Dumpster_01', nivel)]);
    const [c] = await controller.listar({});
    expect(c.nivel_estado).toBe(estado);
  });

  it('sem leituras devolve nível e estado a null, não 0 %', async () => {
    findMany.mockResolvedValue([copia('Dumpster_02', null)]);
    const [c] = await controller.listar({});
    expect(c.nivel_atual).toBeNull();
    expect(c.nivel_estado).toBeNull();
  });

  it('deixa de fora os contentores removidos', async () => {
    findMany.mockResolvedValue([]);
    await controller.listar({});
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { removidoEm: null } }),
    );
  });

  it('filtra por zona', async () => {
    findMany.mockResolvedValue([]);
    await controller.listar({ zona: 'Lagoa' });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { removidoEm: null, zona: 'Lagoa' } }),
    );
  });

  it('filtra por uma lista de estados separada por vírgulas', async () => {
    findMany.mockResolvedValue([
      copia('A', '10.00'),
      copia('B', '85.00'),
      copia('C', '99.00'),
      copia('D', null),
    ]);
    const lista = await controller.listar({ estado: 'AVISO,CRITICO' });
    expect(lista.map((c) => c.id)).toEqual(['B', 'C']);
  });

  it('recusa um estado repetido na query com 400', async () => {
    await expect(
      controller.listar({ estado: ['AVISO', 'CRITICO'] as unknown as string }),
    ).rejects.toThrow(BadRequestException);
  });

  it('recusa um estado inválido com 400', async () => {
    await expect(controller.listar({ estado: 'CHEIO' })).rejects.toThrow(
      BadRequestException,
    );
  });
});
