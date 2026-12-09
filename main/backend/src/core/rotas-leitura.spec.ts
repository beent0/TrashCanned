import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, RotaEstado } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CicloVidaRotas } from './ciclo-vida-rotas';
import { GeracaoRotas } from './geracao-rotas';
import { ProcessRotasController } from './process-rotas.controller';
import { SystemRotasController } from './system-rotas.controller';
import { SystemRotasService } from './system-rotas.service';

function resposta(corpo: unknown, status = 200) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Leitura de rotas (System + Process)', () => {
  const registoExemplo = {
    id: 14,
    data: new Date('2026-12-08T00:00:00Z'),
    estado: RotaEstado.APROVADA,
    depositoId: 1,
    supervisorId: 2,
    operadorId: 3,
    otimizada: true,
    distanciaEstimadaKm: new Prisma.Decimal(18.4),
    duracaoEstimadaMin: 35,
    horaInicio: null,
    horaFim: null,
    paragens: [
      {
        id: 101,
        ordem: 1,
        contentorId: 'Dumpster_03',
        recolha: null,
      },
      {
        id: 102,
        ordem: 2,
        contentorId: 'Dumpster_01',
        recolha: { id: 500 },
      },
    ],
  };

  describe('SystemRotasService e SystemRotasController', () => {
    let prismaFalso: {
      rota: {
        count: jest.Mock;
        findMany: jest.Mock;
        findUnique: jest.Mock;
      };
    };
    let service: SystemRotasService;
    let controller: SystemRotasController;

    beforeEach(() => {
      prismaFalso = {
        rota: {
          count: jest.fn().mockResolvedValue(1),
          findMany: jest.fn().mockResolvedValue([registoExemplo]),
          findUnique: jest.fn().mockResolvedValue(registoExemplo),
        },
      };
      service = new SystemRotasService(
        prismaFalso as unknown as PrismaService,
        () => new Date(),
      );
      controller = new SystemRotasController(service);
    });

    it('lista rotas paginadas em formato DTO com filtros e ordenação descendente', async () => {
      const pagina = await controller.listar({
        estado: 'APROVADA',
        operador_id: '3',
        data: '2026-12-08',
        page: '2',
        limit: '10',
      });

      expect(prismaFalso.rota.count).toHaveBeenCalledWith({
        where: {
          estado: RotaEstado.APROVADA,
          operadorId: 3,
          data: new Date('2026-12-08T00:00:00Z'),
        },
      });
      expect(prismaFalso.rota.findMany).toHaveBeenCalledWith({
        where: {
          estado: RotaEstado.APROVADA,
          operadorId: 3,
          data: new Date('2026-12-08T00:00:00Z'),
        },
        include: {
          paragens: { orderBy: { ordem: 'asc' }, include: { recolha: true } },
        },
        orderBy: [{ data: 'desc' }, { id: 'desc' }],
        skip: 10,
        take: 10,
      });
      expect(pagina).toEqual({
        total: 1,
        page: 2,
        limit: 10,
        items: [
          {
            id: 14,
            data: '2026-12-08',
            estado: RotaEstado.APROVADA,
            deposito_id: 1,
            supervisor_id: 2,
            operador_id: 3,
            otimizada: true,
            distancia_estimada_km: 18.4,
            duracao_estimada_min: 35,
            hora_inicio: null,
            hora_fim: null,
            paragens: [
              {
                id: 101,
                ordem: 1,
                contentor_id: 'Dumpster_03',
                recolhida: false,
              },
              {
                id: 102,
                ordem: 2,
                contentor_id: 'Dumpster_01',
                recolhida: true,
              },
            ],
          },
        ],
      });
    });

    it('rejeita filtros inválidos na listagem e rotaId não positivo com 400', () => {
      expect(() => controller.listar({ estado: 'INVALIDO' })).toThrow(
        BadRequestException,
      );
      expect(() => controller.listar({ operador_id: 'abc' })).toThrow(
        BadRequestException,
      );
      expect(() => controller.listar({ data: '08-12-2026' })).toThrow(
        BadRequestException,
      );
      expect(() => controller.obter(0)).toThrow(BadRequestException);
    });

    it('devolve uma rota por id ou 404 quando não existe', async () => {
      const rota = await controller.obter(14);
      expect(rota.id).toBe(14);
      expect(rota.paragens[1].recolhida).toBe(true);

      prismaFalso.rota.findUnique.mockResolvedValueOnce(null);
      await expect(controller.obter(999)).rejects.toThrow(NotFoundException);
    });
  });

  describe('ProcessRotasController', () => {
    let fetchFalso: jest.SpyInstance;
    const geracaoFalsa = { gerar: jest.fn() } as unknown as GeracaoRotas;
    const controller = new ProcessRotasController(
      geracaoFalsa,
      {} as CicloVidaRotas,
    );
    const paginaExemplo = {
      total: 1,
      page: 1,
      limit: 20,
      items: [{ id: 14, data: '2026-12-08', estado: 'GERADA', paragens: [] }],
    };

    beforeEach(() => {
      fetchFalso = jest
        .spyOn(global, 'fetch')
        .mockResolvedValue(resposta(paginaExemplo));
    });

    afterEach(() => fetchFalso.mockRestore());

    it('encaminha GET /process/rotas para /system/rotas com paginação e filtros', async () => {
      const res = await controller.listar({
        estado: 'GERADA',
        operador_id: '3',
        data: '2026-12-08',
        page: '1',
        limit: '50',
      });
      expect(res).toEqual(paginaExemplo);

      const [url] = fetchFalso.mock.calls[0] as [string];
      const parsed = new URL(url);
      expect(parsed.pathname).toBe('/api/v1/system/rotas');
      expect(parsed.searchParams.get('estado')).toBe('GERADA');
      expect(parsed.searchParams.get('operador_id')).toBe('3');
      expect(parsed.searchParams.get('data')).toBe('2026-12-08');
      expect(parsed.searchParams.get('limit')).toBe('50');
    });

    it('valida query e rotaId antes de chamar System', () => {
      expect(() => controller.listar({ estado: 'ERRADO' })).toThrow(
        BadRequestException,
      );
      expect(() => controller.obter(0)).toThrow(BadRequestException);
      expect(fetchFalso).not.toHaveBeenCalled();
    });

    it('encaminha GET /process/rotas/:rotaId e propaga 404 ou 502', async () => {
      fetchFalso.mockResolvedValueOnce(
        resposta({ message: 'Rota 99 não encontrada.' }, 404),
      );
      const err404 = await controller.obter(99).catch((e: HttpException) => e);
      expect(err404).toBeInstanceOf(HttpException);
      expect((err404 as HttpException).getStatus()).toBe(404);

      fetchFalso.mockRejectedValueOnce(new TypeError('fetch failed'));
      await expect(controller.obter(14)).rejects.toThrow(BadGatewayException);
    });
  });

  describe('ProcessRotasController: entrada do ciclo de vida (KAN-57)', () => {
    const ciclo = {
      aprovar: jest.fn().mockResolvedValue({ id: 14 }),
      ajustar: jest.fn().mockResolvedValue({ id: 14 }),
      iniciar: jest.fn().mockResolvedValue({ id: 14 }),
      registarRecolha: jest.fn().mockResolvedValue({ id: 88 }),
    };
    const controller = new ProcessRotasController(
      {} as GeracaoRotas,
      ciclo as unknown as CicloVidaRotas,
    );

    beforeEach(() => jest.clearAllMocks());

    it('aprovar encaminha os ids do operador e do supervisor', async () => {
      await controller.aprovar(14, { operador_id: 12, supervisor_id: 3 });
      expect(ciclo.aprovar).toHaveBeenCalledWith(14, {
        operadorId: 12,
        supervisorId: 3,
      });
    });

    it.each([
      ['sem operador_id', { supervisor_id: 3 }],
      ['sem supervisor_id', { operador_id: 12 }],
      ['operador_id em texto', { operador_id: '12', supervisor_id: 3 }],
      ['supervisor_id a zero', { operador_id: 12, supervisor_id: 0 }],
    ])('aprovar responde 400 %s', (_caso, body) => {
      expect(() => controller.aprovar(14, body)).toThrow(BadRequestException);
      expect(ciclo.aprovar).not.toHaveBeenCalled();
    });

    it('iniciar responde 400 sem operador_id inteiro', () => {
      expect(() => controller.iniciar(14, { operador_id: 1.5 })).toThrow(
        BadRequestException,
      );
      expect(ciclo.iniciar).not.toHaveBeenCalled();
    });

    it('ajustar passa as paragens em bruto ao ciclo de vida, que as valida', async () => {
      await controller.ajustar(14, { paragens: 'nada' });
      expect(ciclo.ajustar).toHaveBeenCalledWith(14, 'nada');
    });

    it('registarRecolha encaminha a recolha, com observacoes a null por omissão', async () => {
      await controller.registarRecolha(14, 51, {
        data_hora: '2026-12-08T08:40:00Z',
        operador_id: 12,
      });
      expect(ciclo.registarRecolha).toHaveBeenCalledWith(14, 51, {
        operadorId: 12,
        dataHora: '2026-12-08T08:40:00Z',
        observacoes: null,
      });
    });

    it.each([
      ['sem operador_id', { data_hora: '2026-12-08T08:40:00Z' }],
      [
        'com observacoes que não são texto',
        { data_hora: '2026-12-08T08:40:00Z', operador_id: 12, observacoes: 7 },
      ],
    ])('registarRecolha responde 400 %s', (_caso, body) => {
      expect(() => controller.registarRecolha(14, 51, body)).toThrow(
        BadRequestException,
      );
      expect(ciclo.registarRecolha).not.toHaveBeenCalled();
    });
  });
});
