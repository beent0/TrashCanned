import {
  BadRequestException,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { IS_PUBLIC_KEY } from '../auth/decorators';
import {
  CHAVE_PARCEIRO_INVALIDA,
  ParceiroApiKeyGuard,
} from '../auth/parceiro-api-key.guard';
import { CicloVidaRotas } from '../core/ciclo-vida-rotas';
import { GeracaoRotas } from '../core/geracao-rotas';
import { ProcessRotasController } from '../core/process-rotas.controller';
import { SystemRotasController } from '../core/system-rotas.controller';
import { SystemRotasService } from '../core/system-rotas.service';
import { ParceiroController } from './parceiro.controller';

function respostaJson(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as Response;
}

function mockContext(headers: Record<string, string | string[] | undefined>) {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ headers }),
    }),
  } as unknown as ExecutionContext;
}

describe('Integração Câmara Municipal (KAN-64)', () => {
  const envOriginal = {
    key: process.env.PARCEIRO_API_KEY,
    keys: process.env.PARCEIRO_API_KEYS,
  };

  afterEach(() => {
    if (envOriginal.key === undefined) delete process.env.PARCEIRO_API_KEY;
    else process.env.PARCEIRO_API_KEY = envOriginal.key;

    if (envOriginal.keys === undefined) delete process.env.PARCEIRO_API_KEYS;
    else process.env.PARCEIRO_API_KEYS = envOriginal.keys;
  });

  describe('ParceiroApiKeyGuard', () => {
    const guard = new ParceiroApiKeyGuard();

    it('aceita X-API-Key válida em PARCEIRO_API_KEY ou PARCEIRO_API_KEYS', () => {
      process.env.PARCEIRO_API_KEY = 'chave-camara-1';
      expect(
        guard.canActivate(mockContext({ 'x-api-key': 'chave-camara-1' })),
      ).toBe(true);

      delete process.env.PARCEIRO_API_KEY;
      process.env.PARCEIRO_API_KEYS = 'chave-antiga, chave-nova';
      expect(
        guard.canActivate(mockContext({ 'x-api-key': 'chave-nova' })),
      ).toBe(true);
    });

    it('rejeita pedido sem chave, com chave errada ou sem configuração com 401', () => {
      process.env.PARCEIRO_API_KEY = 'chave-camara-1';

      expect(() => guard.canActivate(mockContext({}))).toThrow(
        new UnauthorizedException(CHAVE_PARCEIRO_INVALIDA),
      );
      expect(() =>
        guard.canActivate(mockContext({ 'x-api-key': 'errada' })),
      ).toThrow(UnauthorizedException);

      delete process.env.PARCEIRO_API_KEY;
      delete process.env.PARCEIRO_API_KEYS;
      expect(() =>
        guard.canActivate(mockContext({ 'x-api-key': 'chave-camara-1' })),
      ).toThrow(UnauthorizedException);
    });
  });

  describe('ParceiroController', () => {
    let fetchSpy: jest.SpyInstance;
    const controller = new ParceiroController();

    beforeEach(() => {
      fetchSpy = jest.spyOn(global, 'fetch');
    });

    afterEach(() => {
      fetchSpy.mockRestore();
    });

    it('está marcado como @Public() para contornar JWT e protegido pelo guard de API key', () => {
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, ParceiroController)).toBe(true);
    });

    it('GET /exp/parceiro/contentores devolve array enriquecido com filtro opcional de zona', async () => {
      fetchSpy.mockImplementation((url: string) => {
        if (url.includes('/process/contentores')) {
          expect(url).toContain('zona=Sete+Cidades');
          return Promise.resolve(
            respostaJson({
              items: [
                {
                  id: 'CNT-01',
                  zona: 'Sete Cidades',
                  localizacao: [37.8396, -25.7942],
                  capacidade_l: 1000,
                  limiar_aviso: 80,
                  limiar_critico: 95,
                  ultima_recolha: null,
                  sensor_id: 'SNS-01',
                },
              ],
              page: 1,
              limit: 100,
              total: 1,
            }),
          );
        }
        return Promise.resolve(
          respostaJson([
            {
              id: 'CNT-01',
              nivel_atual: 84.5,
              nivel_estado: 'AVISO',
              sensor_id: 'SNS-01',
            },
          ]),
        );
      });

      const res = await controller.contentores('Sete Cidades');
      expect(res).toEqual([
        {
          id: 'CNT-01',
          zona: 'Sete Cidades',
          localizacao: [37.8396, -25.7942],
          capacidade_l: 1000,
          limiar_aviso: 80,
          limiar_critico: 95,
          ultima_recolha: null,
          sensor_id: 'SNS-01',
          nivel_atual: 84.5,
          nivel_estado: 'AVISO',
        },
      ]);
    });

    it('GET /exp/parceiro/contentores recusa zona não textual com 400', async () => {
      await expect(controller.contentores(['Z1'])).rejects.toThrow(
        BadRequestException,
      );
    });

    it('GET /exp/parceiro/indicadores agrega total_recolhas e taxa_ocupacao_media', async () => {
      fetchSpy.mockImplementation((url: string) => {
        if (url.includes('/process/rotas/recolhas/total')) {
          expect(url).toContain('data_inicio=2026-12-01');
          expect(url).toContain('data_fim=2026-12-09');
          return Promise.resolve(respostaJson({ total_recolhas: 14 }));
        }
        return Promise.resolve(
          respostaJson([
            { id: 'CNT-01', nivel_atual: 50, nivel_estado: 'NORMAL' },
            { id: 'CNT-02', nivel_atual: 85.5, nivel_estado: 'AVISO' },
            { id: 'CNT-03', nivel_atual: null, nivel_estado: null },
          ]),
        );
      });

      const res = await controller.indicadores('2026-12-01', '2026-12-09');
      expect(res).toEqual({
        periodo: '2026-12-01 a 2026-12-09',
        total_recolhas: 14,
        taxa_ocupacao_media: 67.75,
      });
    });

    it('GET /exp/parceiro/indicadores devolve 0 de ocupação quando nenhum contentor tem leituras', async () => {
      fetchSpy.mockImplementation((url: string) => {
        if (url.includes('/process/rotas/recolhas/total')) {
          return Promise.resolve(respostaJson({ total_recolhas: 0 }));
        }
        return Promise.resolve(
          respostaJson([
            { id: 'CNT-01', nivel_atual: null, nivel_estado: null },
          ]),
        );
      });

      const res = await controller.indicadores('2026-12-01', '2026-12-09');
      expect(res).toEqual({
        periodo: '2026-12-01 a 2026-12-09',
        total_recolhas: 0,
        taxa_ocupacao_media: 0,
      });
    });

    it.each([
      [undefined, '2026-12-09'],
      ['2026-12-01', undefined],
      ['2026-02-30', '2026-03-01'],
      ['2026-12-10', '2026-12-09'],
    ])(
      'GET /exp/parceiro/indicadores recusa (%s, %s) com 400',
      async (inicio, fim) => {
        await expect(controller.indicadores(inicio, fim)).rejects.toThrow(
          BadRequestException,
        );
        expect(fetchSpy).not.toHaveBeenCalled();
      },
    );
  });

  describe('Contagem de recolhas (System + Process)', () => {
    it('SystemRotasService.contarRecolhas conta recolhas no intervalo UTC do dia', async () => {
      const prismaFalso = {
        recolha: { count: jest.fn().mockResolvedValue(7) },
      };
      const service = new SystemRotasService(
        prismaFalso as unknown as PrismaService,
        () => new Date(),
      );
      const sysController = new SystemRotasController(service);

      const res = await sysController.totalRecolhas('2026-12-01', '2026-12-09');
      expect(res).toEqual({ total_recolhas: 7 });
      expect(prismaFalso.recolha.count).toHaveBeenCalledWith({
        where: {
          dataHora: {
            gte: new Date('2026-12-01T00:00:00.000Z'),
            lte: new Date('2026-12-09T23:59:59.999Z'),
          },
        },
      });
    });

    it('ProcessRotasController.totalRecolhas encaminha para System e valida datas', async () => {
      const fetchSpy = jest
        .spyOn(global, 'fetch')
        .mockResolvedValueOnce(respostaJson({ total_recolhas: 12 }));

      const procController = new ProcessRotasController(
        {} as GeracaoRotas,
        {} as CicloVidaRotas,
      );

      expect(
        await procController.totalRecolhas('2026-12-01', '2026-12-09'),
      ).toEqual({ total_recolhas: 12 });
      const [url] = fetchSpy.mock.calls[0] as [string];
      expect(new URL(url).pathname).toBe('/api/v1/system/rotas/recolhas/total');

      expect(() =>
        procController.totalRecolhas('2026-12-10', '2026-12-09'),
      ).toThrow(BadRequestException);

      fetchSpy.mockRestore();
    });
  });
});
