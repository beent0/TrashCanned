import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  HttpException,
  UnauthorizedException,
} from '@nestjs/common';
import { Role, RotaEstado } from '@prisma/client';
import type { JwtUserPayload } from '../auth/auth.types';
import { ROLES_KEY } from '../auth/decorators';
import type { PaginaRotasDto, RotaDto } from '../core/rotas.types';
import { ExperienceRotasController } from './rotas.controller';

function resposta(corpo: unknown, status = 200) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function utilizador(role: Role, sub = 2): JwtUserPayload {
  return {
    sub,
    email: `${role.toLowerCase()}@trashcanned.pt`,
    role,
  };
}

describe('ExperienceRotasController', () => {
  let fetchFalso: jest.SpyInstance;
  const controller = new ExperienceRotasController();

  const rotaExemplo: RotaDto = {
    id: 21,
    data: '2026-12-08',
    estado: RotaEstado.APROVADA,
    deposito_id: 1,
    supervisor_id: 2,
    operador_id: 3,
    otimizada: false,
    distancia_estimada_km: 9.8,
    duracao_estimada_min: null,
    hora_inicio: null,
    hora_fim: null,
    paragens: [
      {
        id: 1,
        ordem: 1,
        contentor_id: 'Dumpster_01',
        recolhida: false,
      },
    ],
  };

  const paginaExemplo: PaginaRotasDto = {
    total: 1,
    page: 1,
    limit: 20,
    items: [rotaExemplo],
  };

  beforeEach(() => {
    fetchFalso = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(resposta(paginaExemplo));
  });

  afterEach(() => fetchFalso.mockRestore());

  it('SUPERVISOR lista todas as rotas sem restringir operador_id', async () => {
    const res = await controller.listar(
      { estado: 'GERADA', page: '2', limit: '10' },
      utilizador(Role.SUPERVISOR, 2),
    );
    expect(res).toEqual(paginaExemplo);

    const [url, init] = fetchFalso.mock.calls[0] as [string, RequestInit];
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/api/v1/process/rotas');
    expect(parsed.searchParams.get('estado')).toBe('GERADA');
    expect(parsed.searchParams.get('page')).toBe('2');
    expect(parsed.searchParams.get('limit')).toBe('10');
    expect(parsed.searchParams.get('operador_id')).toBeNull();
    expect(init.headers as Record<string, string>).toHaveProperty(
      'Authorization',
      expect.stringMatching(/^Bearer /),
    );
  });

  it('OPERADOR força operador_id ao seu próprio id na listagem', async () => {
    await controller.listar({}, utilizador(Role.OPERADOR, 3));
    const [url] = fetchFalso.mock.calls[0] as [string];
    const parsed = new URL(url);
    expect(parsed.searchParams.get('operador_id')).toBe('3');
  });

  it('OPERADOR acede ao detalhe da sua rota e recebe 403 se pertencer a outro', async () => {
    fetchFalso.mockResolvedValueOnce(resposta(rotaExemplo));
    const propria = await controller.obter(21, utilizador(Role.OPERADOR, 3));
    expect(propria).toEqual(rotaExemplo);

    fetchFalso.mockResolvedValueOnce(resposta(rotaExemplo));
    await expect(
      controller.obter(21, utilizador(Role.OPERADOR, 99)),
    ).rejects.toThrow(ForbiddenException);

    fetchFalso.mockResolvedValueOnce(
      resposta({ ...rotaExemplo, operador_id: null }),
    );
    await expect(
      controller.obter(21, utilizador(Role.OPERADOR, 3)),
    ).rejects.toThrow(ForbiddenException);
  });

  it('SUPERVISOR acede ao detalhe de qualquer rota', async () => {
    fetchFalso.mockResolvedValueOnce(
      resposta({ ...rotaExemplo, operador_id: null }),
    );
    const rota = await controller.obter(21, utilizador(Role.SUPERVISOR, 2));
    expect(rota.id).toBe(21);
  });

  it('rejeita utilizador ausente com 401 e parâmetros inválidos com 400', async () => {
    expect(() => controller.listar({}, undefined)).toThrow(
      UnauthorizedException,
    );
    expect(() =>
      controller.listar({ estado: 'INVALIDO' }, utilizador(Role.SUPERVISOR)),
    ).toThrow(BadRequestException);
    await expect(controller.obter(21, undefined)).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(
      controller.obter(0, utilizador(Role.SUPERVISOR)),
    ).rejects.toThrow(BadRequestException);
    expect(fetchFalso).not.toHaveBeenCalled();
  });

  describe('trajeto (KAN-110)', () => {
    const trajeto = {
      coordenadas: [
        [37.7445, -25.652],
        [37.74, -25.66],
        [37.7445, -25.652],
      ],
    };

    it('OPERADOR recebe o trajeto da sua rota pedido ao core', async () => {
      fetchFalso
        .mockResolvedValueOnce(resposta(rotaExemplo))
        .mockResolvedValueOnce(resposta(trajeto));

      await expect(
        controller.trajeto(21, utilizador(Role.OPERADOR, 3)),
      ).resolves.toEqual(trajeto);
      const [url] = fetchFalso.mock.calls[1] as [string];
      expect(new URL(url).pathname).toBe('/api/v1/process/rotas/21/trajeto');
    });

    it('OPERADOR recebe 403 no trajeto de outra rota, sem pedir o trajeto', async () => {
      fetchFalso.mockResolvedValueOnce(resposta(rotaExemplo));

      await expect(
        controller.trajeto(21, utilizador(Role.OPERADOR, 99)),
      ).rejects.toThrow(ForbiddenException);
      expect(fetchFalso).toHaveBeenCalledTimes(1);
    });

    it('SUPERVISOR recebe o trajeto de qualquer rota e o 503 do core passa', async () => {
      fetchFalso
        .mockResolvedValueOnce(resposta({ ...rotaExemplo, operador_id: null }))
        .mockResolvedValueOnce(resposta(trajeto));
      await expect(
        controller.trajeto(21, utilizador(Role.SUPERVISOR, 2)),
      ).resolves.toEqual(trajeto);

      fetchFalso
        .mockResolvedValueOnce(resposta(rotaExemplo))
        .mockResolvedValueOnce(
          resposta({ message: 'Serviço de direções indisponível.' }, 503),
        );
      const erro = (await controller
        .trajeto(21, utilizador(Role.SUPERVISOR, 2))
        .catch((e: unknown) => e)) as HttpException;
      expect(erro.getStatus()).toBe(503);
    });

    it('rejeita rotaId inválido com 400 sem chamar o core', async () => {
      await expect(
        controller.trajeto(0, utilizador(Role.SUPERVISOR)),
      ).rejects.toThrow(BadRequestException);
      expect(fetchFalso).not.toHaveBeenCalled();
    });
  });

  it('encaminha POST /exp/rotas/gerar e preserva 409/422 e 502', async () => {
    fetchFalso.mockResolvedValueOnce(resposta(rotaExemplo, 201));
    const gerada = await controller.gerar({ deposito_id: 1 });
    expect(gerada).toEqual(rotaExemplo);

    const [url, init] = fetchFalso.mock.calls[0] as [string, RequestInit];
    expect(new URL(url).pathname).toBe('/api/v1/process/rotas/gerar');
    expect(init.method).toBe('POST');

    fetchFalso.mockResolvedValueOnce(
      resposta({ message: 'Já existe uma rota aprovada para hoje.' }, 409),
    );
    const err409 = await controller.gerar({}).catch((e: HttpException) => e);
    expect(err409).toBeInstanceOf(HttpException);
    expect((err409 as HttpException).getStatus()).toBe(409);

    fetchFalso.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(controller.gerar({})).rejects.toThrow(BadGatewayException);
  });

  describe('ciclo de vida (KAN-57)', () => {
    const pedidoN = (n: number) => {
      const [url, init] = fetchFalso.mock.calls[n] as [string, RequestInit];
      return {
        caminho: new URL(url).pathname,
        metodo: init.method,
        corpo: init.body ? (JSON.parse(init.body as string) as unknown) : null,
      };
    };

    it.each([
      ['aprovar', [Role.SUPERVISOR]],
      ['ajustar', [Role.SUPERVISOR]],
      ['iniciar', [Role.OPERADOR]],
      ['registarRecolha', [Role.OPERADOR]],
    ] as const)('%s só para %j', (metodo, perfis) => {
      const handler = Object.getOwnPropertyDescriptor(
        ExperienceRotasController.prototype,
        metodo,
      )?.value as object;
      expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual(perfis);
    });

    it('aprovar envia o operador escolhido e o supervisor autenticado', async () => {
      fetchFalso.mockResolvedValueOnce(resposta(rotaExemplo));

      await controller.aprovar(
        21,
        { operador_id: 3 },
        utilizador(Role.SUPERVISOR, 2),
      );

      expect(pedidoN(0)).toEqual({
        caminho: '/api/v1/process/rotas/21/aprovar',
        metodo: 'PATCH',
        corpo: { operador_id: 3, supervisor_id: 2 },
      });
    });

    it('ajustar encaminha as paragens', async () => {
      fetchFalso.mockResolvedValueOnce(resposta(rotaExemplo));
      const paragens = [{ contentor_id: 'Dumpster_01', ordem: 1 }];

      await controller.ajustar(21, { paragens });

      expect(pedidoN(0)).toEqual({
        caminho: '/api/v1/process/rotas/21/ajustar',
        metodo: 'PUT',
        corpo: { paragens },
      });
    });

    it('iniciar envia o operador autenticado; outro operador recebe 403 sem iniciar', async () => {
      fetchFalso
        .mockResolvedValueOnce(resposta(rotaExemplo))
        .mockResolvedValueOnce(resposta(rotaExemplo));
      await controller.iniciar(21, utilizador(Role.OPERADOR, 3));
      expect(pedidoN(1)).toEqual({
        caminho: '/api/v1/process/rotas/21/iniciar',
        metodo: 'PATCH',
        corpo: { operador_id: 3 },
      });

      fetchFalso.mockClear();
      fetchFalso.mockResolvedValueOnce(resposta(rotaExemplo));
      await expect(
        controller.iniciar(21, utilizador(Role.OPERADOR, 99)),
      ).rejects.toThrow(ForbiddenException);
      expect(fetchFalso).toHaveBeenCalledTimes(1);
    });

    it('registarRecolha envia data_hora, observacoes e o operador autenticado; outro operador recebe 403', async () => {
      const corpo = {
        data_hora: '2026-12-08T08:40:00Z',
        observacoes: 'Tampa partida',
      };
      fetchFalso
        .mockResolvedValueOnce(resposta(rotaExemplo))
        .mockResolvedValueOnce(resposta({ id: 88 }, 201));
      await controller.registarRecolha(
        21,
        1,
        corpo,
        utilizador(Role.OPERADOR, 3),
      );
      expect(pedidoN(1)).toEqual({
        caminho: '/api/v1/process/rotas/21/paragens/1/recolhas',
        metodo: 'POST',
        corpo: { ...corpo, operador_id: 3 },
      });

      fetchFalso.mockClear();
      fetchFalso.mockResolvedValueOnce(resposta(rotaExemplo));
      await expect(
        controller.registarRecolha(21, 1, corpo, utilizador(Role.OPERADOR, 99)),
      ).rejects.toThrow(ForbiddenException);
      expect(fetchFalso).toHaveBeenCalledTimes(1);
    });
  });
});
