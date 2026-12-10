import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  UnauthorizedException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import type { JwtUserPayload } from '../auth/auth.types';
import { AlertasController } from './alertas.controller';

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

describe('AlertasController (Experience)', () => {
  let fetchFalso: jest.SpyInstance;
  const controller = new AlertasController();
  const paginaExemplo = {
    total: 1,
    page: 1,
    limit: 20,
    items: [
      {
        id: 305,
        tipo: 'CONTENTOR_CHEIO',
        estado: 'ATIVO',
        data: '2026-06-01T10:00:00.000Z',
        descricao: 'Contentor Dumpster_01 atingiu 96.0%.',
        contentor_id: 'Dumpster_01',
        sensor_id: 'SNS-SIM-001',
        reconhecido_por_id: null,
        resolvido_por_id: null,
      },
    ],
  };

  beforeEach(() => {
    fetchFalso = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(resposta(paginaExemplo));
  });

  afterEach(() => fetchFalso.mockRestore());

  it('ADMIN lista todos os tipos sem restringir o filtro tipo', async () => {
    const resultado = await controller.listar({}, utilizador(Role.ADMIN, 1));
    expect(resultado).toEqual(paginaExemplo);

    const [url, init] = fetchFalso.mock.calls[0] as [string, RequestInit];
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/api/v1/process/alertas');
    expect(parsed.searchParams.get('page')).toBe('1');
    expect(parsed.searchParams.get('limit')).toBe('20');
    expect(parsed.searchParams.get('tipo')).toBeNull();
    expect(init.headers as Record<string, string>).toHaveProperty(
      'Authorization',
      expect.stringMatching(/^Bearer /),
    );
  });

  it.each([Role.OPERADOR, Role.SUPERVISOR])(
    '%s só recebe alertas de enchimento',
    async (role) => {
      await controller.listar({ estado: 'ATIVO' }, utilizador(role));
      const [url] = fetchFalso.mock.calls[0] as [string];
      const parsed = new URL(url);
      expect(parsed.searchParams.get('estado')).toBe('ATIVO');
      expect(parsed.searchParams.get('tipo')).toBe(
        'CONTENTOR_QUASE_CHEIO,CONTENTOR_CHEIO',
      );
    },
  );

  it('TECNICO só recebe alertas SENSOR_SEM_COMUNICACAO', async () => {
    await controller.listar({}, utilizador(Role.TECNICO, 4));
    const [url] = fetchFalso.mock.calls[0] as [string];
    const parsed = new URL(url);
    expect(parsed.searchParams.get('tipo')).toBe('SENSOR_SEM_COMUNICACAO');
  });

  it('devolve lista vazia sem chamar a Monitorização quando o filtro tipo não é visível para o perfil', async () => {
    const resultado = await controller.listar(
      { tipo: 'SENSOR_SEM_COMUNICACAO', page: '2', limit: '10' },
      utilizador(Role.OPERADOR, 3),
    );
    expect(resultado).toEqual({ total: 0, page: 2, limit: 10, items: [] });
    expect(fetchFalso).not.toHaveBeenCalled();
  });

  it('interseta o filtro tipo pedido com os tipos permitidos ao perfil', async () => {
    await controller.listar(
      { tipo: 'CONTENTOR_CHEIO,SENSOR_SEM_COMUNICACAO' },
      utilizador(Role.SUPERVISOR, 2),
    );
    const [url] = fetchFalso.mock.calls[0] as [string];
    const parsed = new URL(url);
    expect(parsed.searchParams.get('tipo')).toBe('CONTENTOR_CHEIO');
  });

  it('rejeita utilizador ausente com 401 e query inválida com 400', async () => {
    await expect(controller.listar({}, undefined)).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(
      controller.listar({ estado: 'INVALIDO' }, utilizador(Role.ADMIN, 1)),
    ).rejects.toThrow(BadRequestException);
    expect(fetchFalso).not.toHaveBeenCalled();
  });

  it('encaminha reconhecer para a Monitorização com utilizador_id do token', async () => {
    const atualizado = {
      ...paginaExemplo.items[0],
      estado: 'RECONHECIDO',
      reconhecido_por_id: 3,
    };
    fetchFalso
      .mockResolvedValueOnce(resposta(paginaExemplo.items[0]))
      .mockResolvedValueOnce(resposta(atualizado));

    const resultado = await controller.reconhecer(
      305,
      utilizador(Role.OPERADOR, 3),
    );
    expect(resultado).toEqual(atualizado);

    const [urlAlerta, initAlerta] = fetchFalso.mock.calls[0] as [
      string,
      RequestInit | undefined,
    ];
    expect(new URL(urlAlerta).pathname).toBe('/api/v1/process/alertas/305');
    expect(initAlerta?.method).toBeUndefined();

    const [url, init] = fetchFalso.mock.calls[1] as [string, RequestInit];
    expect(new URL(url).pathname).toBe(
      '/api/v1/process/alertas/305/reconhecer',
    );
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body as string)).toEqual({ utilizador_id: 3 });
  });

  it('encaminha resolver para a Monitorização com utilizador_id do token', async () => {
    const alertaSemComunicacao = {
      ...paginaExemplo.items[0],
      tipo: 'SENSOR_SEM_COMUNICACAO',
    };
    const atualizado = {
      ...alertaSemComunicacao,
      estado: 'RESOLVIDO',
      resolvido_por_id: 4,
    };
    fetchFalso
      .mockResolvedValueOnce(resposta(alertaSemComunicacao))
      .mockResolvedValueOnce(resposta(atualizado));

    const resultado = await controller.resolver(
      305,
      utilizador(Role.TECNICO, 4),
    );
    expect(resultado).toEqual(atualizado);

    const [url, init] = fetchFalso.mock.calls[1] as [string, RequestInit];
    expect(new URL(url).pathname).toBe('/api/v1/process/alertas/305/resolver');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body as string)).toEqual({ utilizador_id: 4 });
  });

  it('TECNICO recebe 403 ao resolver um alerta CONTENTOR_CHEIO e nada é alterado', async () => {
    fetchFalso.mockResolvedValue(resposta(paginaExemplo.items[0]));

    await expect(
      controller.resolver(305, utilizador(Role.TECNICO, 4)),
    ).rejects.toMatchObject({
      status: 403,
      message: 'Sem permissão para alterar alertas do tipo CONTENTOR_CHEIO.',
    });

    const metodos = fetchFalso.mock.calls.map(
      ([, init]) => (init as RequestInit | undefined)?.method ?? 'GET',
    );
    expect(metodos).not.toContain('PATCH');
  });

  it.each([
    ['reconhecer', Role.TECNICO, 'CONTENTOR_CHEIO'],
    ['reconhecer', Role.TECNICO, 'CONTENTOR_QUASE_CHEIO'],
    ['reconhecer', Role.OPERADOR, 'SENSOR_SEM_COMUNICACAO'],
    ['resolver', Role.OPERADOR, 'SENSOR_SEM_COMUNICACAO'],
    ['reconhecer', Role.SUPERVISOR, 'SENSOR_SEM_COMUNICACAO'],
    ['resolver', Role.SUPERVISOR, 'SENSOR_SEM_COMUNICACAO'],
  ] as const)(
    '%s por %s num alerta %s devolve 403 sem PATCH',
    async (acao, role, tipo) => {
      fetchFalso.mockResolvedValue(
        resposta({ ...paginaExemplo.items[0], tipo }),
      );

      await expect(
        controller[acao](305, utilizador(role, 3)),
      ).rejects.toMatchObject({
        status: 403,
        message: `Sem permissão para alterar alertas do tipo ${tipo}.`,
      });
      expect(fetchFalso).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ['reconhecer', Role.TECNICO, 'SENSOR_SEM_COMUNICACAO'],
    ['reconhecer', Role.OPERADOR, 'CONTENTOR_QUASE_CHEIO'],
    ['resolver', Role.OPERADOR, 'CONTENTOR_QUASE_CHEIO'],
    ['resolver', Role.OPERADOR, 'CONTENTOR_CHEIO'],
    ['reconhecer', Role.SUPERVISOR, 'CONTENTOR_QUASE_CHEIO'],
    ['resolver', Role.SUPERVISOR, 'CONTENTOR_CHEIO'],
  ] as const)(
    '%s por %s num alerta %s chega à Monitorização',
    async (acao, role, tipo) => {
      fetchFalso.mockResolvedValue(
        resposta({ ...paginaExemplo.items[0], tipo }),
      );

      await controller[acao](305, utilizador(role, 3));

      expect(fetchFalso).toHaveBeenCalledTimes(2);
      const [url, init] = fetchFalso.mock.calls[1] as [string, RequestInit];
      expect(new URL(url).pathname).toBe(`/api/v1/process/alertas/305/${acao}`);
      expect(init.method).toBe('PATCH');
    },
  );

  it('reencaminha 404 do alerta inexistente sem enviar PATCH', async () => {
    fetchFalso.mockResolvedValue(
      resposta({ message: 'Alerta não encontrado.' }, 404),
    );

    await expect(
      controller.reconhecer(999, utilizador(Role.OPERADOR, 3)),
    ).rejects.toMatchObject({ status: 404, message: 'Alerta não encontrado.' });
    expect(fetchFalso).toHaveBeenCalledTimes(1);
  });

  it('devolve 502 quando a Monitorização não responde', async () => {
    fetchFalso.mockRejectedValue(new TypeError('fetch failed'));
    await expect(
      controller.listar({}, utilizador(Role.ADMIN, 1)),
    ).rejects.toThrow(BadGatewayException);
    await expect(
      controller.reconhecer(305, utilizador(Role.OPERADOR, 3)),
    ).rejects.toThrow(BadGatewayException);
  });

  it('reencaminha 422 do PATCH da Monitorização com estado e mensagem', async () => {
    fetchFalso
      .mockResolvedValueOnce(resposta(paginaExemplo.items[0]))
      .mockResolvedValueOnce(
        resposta({ message: 'Alerta já se encontra resolvido.' }, 422),
      );
    const erro = await controller
      .resolver(305, utilizador(Role.SUPERVISOR, 2))
      .catch((e: HttpException) => e);
    expect(erro).toBeInstanceOf(HttpException);
    expect((erro as HttpException).getStatus()).toBe(422);
    expect((erro as HttpException).message).toBe(
      'Alerta já se encontra resolvido.',
    );
  });
});
