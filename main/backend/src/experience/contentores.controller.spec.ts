import {
  BadGatewayException,
  BadRequestException,
  HttpException,
} from '@nestjs/common';
import { ContentoresController } from './contentores.controller';

// Como o core os devolve hoje: Prisma em JSON, decimais como texto.
function doCore(id: string, zona = 'Ponta Delgada', sensor = true) {
  return {
    id,
    zona,
    latitude: '37.739612',
    longitude: '-25.668739',
    capacidadeL: '1000',
    limiarAviso: '80',
    limiarCritico: '95',
    ultimaRecolha: null,
    sensor: sensor ? { id: `SNS-${id}`, estado: 'FUNCIONAL' } : null,
  };
}

function daMonitorizacao(id: string, nivel: number, estado: string) {
  return { id, nivel_atual: nivel, nivel_estado: estado };
}

function resposta(corpo: unknown, status = 200) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('ContentoresController (Experience)', () => {
  let fetchFalso: jest.SpyInstance;
  let core: unknown;
  let monitorizacao: unknown;
  const controller = new ContentoresController();

  beforeEach(() => {
    core = [doCore('Dumpster_01'), doCore('Dumpster_02')];
    monitorizacao = [
      daMonitorizacao('Dumpster_01', 57, 'NORMAL'),
      daMonitorizacao('Dumpster_02', 86.5, 'AVISO'),
    ];
    fetchFalso = jest
      .spyOn(global, 'fetch')
      .mockImplementation((url) =>
        Promise.resolve(
          (url as string).includes('/process/monitorizacao/contentores')
            ? resposta(monitorizacao)
            : resposta(core),
        ),
      );
  });

  afterEach(() => fetchFalso.mockRestore());

  it('junta a lista do core com o nível da Monitorização no formato Contentor', async () => {
    expect(await controller.listar({})).toEqual({
      total: 2,
      page: 1,
      limit: 20,
      items: [
        {
          id: 'Dumpster_01',
          zona: 'Ponta Delgada',
          localizacao: [37.739612, -25.668739],
          capacidade_l: 1000,
          nivel_atual: 57,
          nivel_estado: 'NORMAL',
          limiar_aviso: 80,
          limiar_critico: 95,
          ultima_recolha: null,
          sensor_id: 'SNS-Dumpster_01',
        },
        expect.objectContaining({
          id: 'Dumpster_02',
          nivel_atual: 86.5,
          nivel_estado: 'AVISO',
        }),
      ],
    });
  });

  it('usa o token de serviço nos dois pedidos', async () => {
    await controller.listar({});
    expect(fetchFalso).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchFalso.mock.calls) {
      expect(
        (init as RequestInit).headers as Record<string, string>,
      ).toHaveProperty('Authorization', expect.stringMatching(/^Bearer /));
    }
  });

  it('mostra um contentor que ainda não está na cópia, sem nível', async () => {
    core = [doCore('Dumpster_09', 'Lagoa', false)];
    const { items } = await controller.listar({});
    expect(items).toEqual([
      expect.objectContaining({
        id: 'Dumpster_09',
        sensor_id: null,
        nivel_atual: null,
        nivel_estado: null,
      }),
    ]);
  });

  it('filtra por zona', async () => {
    core = [doCore('A', 'Lagoa'), doCore('B', 'Ponta Delgada')];
    const { items, total } = await controller.listar({ zona: 'Lagoa' });
    expect(total).toBe(1);
    expect(items.map((c) => c.id)).toEqual(['A']);
  });

  it('filtra por estados e deixa de fora os contentores sem nível', async () => {
    core = [doCore('A'), doCore('B'), doCore('C')];
    monitorizacao = [
      daMonitorizacao('A', 10, 'NORMAL'),
      daMonitorizacao('B', 99, 'CRITICO'),
    ];
    const { items } = await controller.listar({ estado: 'CRITICO,AVISO' });
    expect(items.map((c) => c.id)).toEqual(['B']);
  });

  it('pagina depois de filtrar', async () => {
    core = ['A', 'B', 'C', 'D', 'E'].map((id) => doCore(id));
    monitorizacao = [];
    expect(await controller.listar({ page: '2', limit: '2' })).toEqual(
      expect.objectContaining({
        total: 5,
        page: 2,
        limit: 2,
        items: [
          expect.objectContaining({ id: 'C' }),
          expect.objectContaining({ id: 'D' }),
        ],
      }),
    );
  });

  it.each([
    [{ estado: 'CHEIO' }],
    [{ page: '0' }],
    [{ limit: '101' }],
    [{ limit: 'abc' }],
    [{ estado: ['AVISO', 'CRITICO'] as unknown as string }],
  ])('recusa %p com 400', async (query) => {
    await expect(controller.listar(query)).rejects.toThrow(BadRequestException);
  });

  it('dá 502 quando a Monitorização não responde', async () => {
    fetchFalso.mockImplementation((url) =>
      (url as string).includes('monitorizacao')
        ? Promise.reject(new TypeError('fetch failed'))
        : Promise.resolve(resposta(core)),
    );
    await expect(controller.listar({})).rejects.toThrow(BadGatewayException);
  });

  it('dá 502 quando o core não responde', async () => {
    fetchFalso.mockImplementation((url) =>
      (url as string).includes('monitorizacao')
        ? Promise.resolve(resposta(monitorizacao))
        : Promise.reject(new TypeError('fetch failed')),
    );
    await expect(controller.listar({})).rejects.toThrow(BadGatewayException);
  });

  it('reencaminha o erro de um serviço com o seu estado e mensagem', async () => {
    fetchFalso.mockImplementation((url) =>
      Promise.resolve(
        (url as string).includes('monitorizacao')
          ? resposta({ message: 'Token de serviço inválido.' }, 401)
          : resposta(core),
      ),
    );
    const erro = await controller.listar({}).catch((e: HttpException) => e);
    expect(erro).toBeInstanceOf(HttpException);
    expect((erro as HttpException).getStatus()).toBe(401);
    expect((erro as HttpException).message).toBe('Token de serviço inválido.');
  });
});
