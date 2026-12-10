import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AlertaEstado, AlertaTipo } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AlertasController } from './alertas.controller';
import { Publicador } from './publicador';
import { TOPICO_ALERTA_ATUALIZADO } from './topicos';

describe('AlertasController (Monitorizacao)', () => {
  const alertaBase = {
    id: 305,
    contentorId: 'Dumpster_01',
    sensorId: 'SNS-SIM-001',
    tipo: AlertaTipo.CONTENTOR_CHEIO,
    estado: AlertaEstado.ATIVO,
    data: new Date('2026-06-01T10:00:00Z'),
    descricao: 'Contentor Dumpster_01 atingiu 96.0% (limiar crítico 95%).',
    reconhecidoPorId: null,
    resolvidoPorId: null,
  };

  let count: jest.Mock;
  let findMany: jest.Mock;
  let findUnique: jest.Mock;
  let updateManyAndReturn: jest.Mock;
  let publicar: jest.Mock;
  let controller: AlertasController;

  beforeEach(async () => {
    count = jest.fn().mockResolvedValue(1);
    findMany = jest.fn().mockResolvedValue([alertaBase]);
    findUnique = jest.fn().mockResolvedValue(alertaBase);
    updateManyAndReturn = jest.fn().mockResolvedValue([
      {
        ...alertaBase,
        estado: AlertaEstado.RECONHECIDO,
        reconhecidoPorId: 2,
      },
    ]);
    publicar = jest.fn().mockResolvedValue(undefined);

    const modulo = await Test.createTestingModule({
      controllers: [AlertasController],
      providers: [
        {
          provide: PrismaService,
          useValue: {
            alerta: { count, findMany, findUnique, updateManyAndReturn },
          },
        },
        { provide: Publicador, useValue: { publicar } },
      ],
    }).compile();

    controller = modulo.get(AlertasController);
  });

  it('devolve o envelope paginado em snake_case ordenado por estado e data', async () => {
    expect(await controller.listar({})).toEqual({
      total: 1,
      page: 1,
      limit: 20,
      items: [
        {
          id: 305,
          tipo: 'CONTENTOR_CHEIO',
          estado: 'ATIVO',
          data: '2026-06-01T10:00:00.000Z',
          descricao:
            'Contentor Dumpster_01 atingiu 96.0% (limiar crítico 95%).',
          contentor_id: 'Dumpster_01',
          sensor_id: 'SNS-SIM-001',
          reconhecido_por_id: null,
          resolvido_por_id: null,
        },
      ],
    });
    expect(findMany).toHaveBeenCalledWith({
      where: {},
      orderBy: [{ estado: 'asc' }, { data: 'desc' }, { id: 'desc' }],
      skip: 0,
      take: 20,
    });
  });

  it('aplica filtros de estado, tipo, contentor_id e paginação', async () => {
    await controller.listar({
      estado: 'ATIVO,RECONHECIDO',
      tipo: 'CONTENTOR_QUASE_CHEIO,CONTENTOR_CHEIO',
      contentor_id: 'Dumpster_01',
      page: '2',
      limit: '10',
    });
    const where = {
      estado: { in: ['ATIVO', 'RECONHECIDO'] },
      tipo: { in: ['CONTENTOR_QUASE_CHEIO', 'CONTENTOR_CHEIO'] },
      contentorId: 'Dumpster_01',
    };
    expect(count).toHaveBeenCalledWith({ where });
    expect(findMany).toHaveBeenCalledWith({
      where,
      orderBy: [{ estado: 'asc' }, { data: 'desc' }, { id: 'desc' }],
      skip: 10,
      take: 10,
    });
  });

  it.each([
    [{ estado: 'FECHADO' }],
    [{ tipo: 'OUTRO' }],
    [{ page: '0' }],
    [{ limit: '0' }],
    [{ limit: '101' }],
    [{ estado: ['ATIVO'] as unknown as string }],
  ])('rejeita query inválida %p com 400', async (query) => {
    await expect(controller.listar(query)).rejects.toThrow(BadRequestException);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('obtém um alerta pelo id em snake_case', async () => {
    expect(await controller.obter(305)).toEqual({
      id: 305,
      tipo: 'CONTENTOR_CHEIO',
      estado: 'ATIVO',
      data: '2026-06-01T10:00:00.000Z',
      descricao: 'Contentor Dumpster_01 atingiu 96.0% (limiar crítico 95%).',
      contentor_id: 'Dumpster_01',
      sensor_id: 'SNS-SIM-001',
      reconhecido_por_id: null,
      resolvido_por_id: null,
    });
    expect(findUnique).toHaveBeenCalledWith({ where: { id: 305 } });
  });

  it('devolve 404 ao obter alerta inexistente', async () => {
    findUnique.mockResolvedValue(null);
    await expect(controller.obter(999)).rejects.toThrow(NotFoundException);
  });

  it('rejeita alertaId não positivo em obter com 400', async () => {
    await expect(controller.obter(0)).rejects.toThrow(BadRequestException);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('reconhece um alerta ATIVO e publica a linha gravada', async () => {
    const resultado = await controller.reconhecer(305, { utilizador_id: 2 });

    expect(resultado).toEqual(
      expect.objectContaining({
        id: 305,
        estado: 'RECONHECIDO',
        reconhecido_por_id: 2,
      }),
    );
    expect(publicar).toHaveBeenCalledWith(TOPICO_ALERTA_ATUALIZADO, resultado);
  });

  it('não falha o reconhecimento se o broker MQTT estiver indisponível', async () => {
    publicar.mockRejectedValue(new Error('broker offline'));
    const resultado = await controller.reconhecer(305, { utilizador_id: 2 });
    expect(resultado.estado).toBe('RECONHECIDO');
  });

  it('devolve 404 ao reconhecer alerta inexistente', async () => {
    updateManyAndReturn.mockResolvedValue([]);
    findUnique.mockResolvedValue(null);
    await expect(
      controller.reconhecer(999, { utilizador_id: 2 }),
    ).rejects.toThrow(NotFoundException);
    expect(publicar).not.toHaveBeenCalled();
  });

  it.each([AlertaEstado.RECONHECIDO, AlertaEstado.RESOLVIDO])(
    'devolve 422 ao reconhecer alerta já em %s, sem publicar',
    async (estado) => {
      updateManyAndReturn.mockResolvedValue([]);
      findUnique.mockResolvedValue({ ...alertaBase, estado });
      await expect(
        controller.reconhecer(305, { utilizador_id: 2 }),
      ).rejects.toMatchObject({
        status: 422,
        message: `Alerta no estado ${estado} não pode ser reconhecido.`,
      });
      expect(publicar).not.toHaveBeenCalled();
    },
  );

  it.each([
    [0, { utilizador_id: 2 }],
    [305, undefined],
    [305, {}],
    [305, { utilizador_id: 0 }],
    [305, { utilizador_id: '2' }],
  ])(
    'rejeita parâmetros inválidos em reconhecer (%p, %p) com 400',
    async (id, body) => {
      await expect(
        controller.reconhecer(id, body as { utilizador_id?: unknown }),
      ).rejects.toThrow(BadRequestException);
      expect(updateManyAndReturn).not.toHaveBeenCalled();
      expect(findUnique).not.toHaveBeenCalled();
    },
  );

  it.each([AlertaEstado.ATIVO, AlertaEstado.RECONHECIDO])(
    'resolve um alerta %s e publica a linha gravada',
    async (estadoInicial) => {
      updateManyAndReturn.mockResolvedValue([
        {
          ...alertaBase,
          estado: AlertaEstado.RESOLVIDO,
          reconhecidoPorId:
            estadoInicial === AlertaEstado.RECONHECIDO ? 2 : null,
          resolvidoPorId: 3,
        },
      ]);

      const resultado = await controller.resolver(305, { utilizador_id: 3 });

      expect(resultado).toEqual(
        expect.objectContaining({
          id: 305,
          estado: 'RESOLVIDO',
          resolvido_por_id: 3,
        }),
      );
      expect(publicar).toHaveBeenCalledWith(
        TOPICO_ALERTA_ATUALIZADO,
        resultado,
      );
    },
  );

  it('devolve 404 ao resolver alerta inexistente', async () => {
    updateManyAndReturn.mockResolvedValue([]);
    findUnique.mockResolvedValue(null);
    await expect(
      controller.resolver(999, { utilizador_id: 3 }),
    ).rejects.toThrow(NotFoundException);
    expect(publicar).not.toHaveBeenCalled();
  });

  it('devolve 422 ao resolver alerta já RESOLVIDO, sem publicar', async () => {
    updateManyAndReturn.mockResolvedValue([]);
    findUnique.mockResolvedValue({
      ...alertaBase,
      estado: AlertaEstado.RESOLVIDO,
    });
    await expect(
      controller.resolver(305, { utilizador_id: 3 }),
    ).rejects.toMatchObject({
      status: 422,
      message: 'Alerta já se encontra resolvido.',
    });
    expect(publicar).not.toHaveBeenCalled();
  });

  it('rejeita alertaId não positivo em resolver com 400', async () => {
    await expect(controller.resolver(0, { utilizador_id: 3 })).rejects.toThrow(
      BadRequestException,
    );
    expect(updateManyAndReturn).not.toHaveBeenCalled();
  });
});
