import {
  BadGatewayException,
  BadRequestException,
  HttpException,
} from '@nestjs/common';
import { ContentoresController } from './contentores.controller';

function respostaJson(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as Response;
}

describe('ContentoresController (Experience)', () => {
  let controller: ContentoresController;
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    controller = new ContentoresController();
    fetchSpy = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('junta a lista do core com o nível da Monitorização', async () => {
    fetchSpy.mockImplementation((url: string) => {
      if (url.includes('/process/contentores')) {
        return Promise.resolve(
          respostaJson({
            items: [
              {
                id: 'Dumpster_01',
                zona: 'Ponta Delgada',
                localizacao: [37.74, -25.67],
                capacidade_l: 1000,
                limiar_aviso: 80,
                limiar_critico: 95,
                ultima_recolha: null,
                sensor_id: 'SNS-SIM-001',
              },
            ],
            page: 1,
            limit: 20,
            total: 1,
          }),
        );
      }
      return Promise.resolve(
        respostaJson([
          {
            id: 'Dumpster_01',
            nivel_atual: 85,
            nivel_estado: 'AVISO',
            sensor_id: 'SNS-SIM-001',
          },
        ]),
      );
    });

    const res = await controller.listar({});
    expect(res.total).toBe(1);
    expect(res.items[0]).toMatchObject({
      id: 'Dumpster_01',
      nivel_atual: 85,
      nivel_estado: 'AVISO',
    });
  });

  it('mostra um contentor que ainda não está na cópia, sem nível', async () => {
    fetchSpy.mockImplementation((url: string) => {
      if (url.includes('/process/contentores')) {
        return Promise.resolve(
          respostaJson({
            items: [
              {
                id: 'Dumpster_02',
                zona: 'Lagoa',
                localizacao: [37.74, -25.57],
                capacidade_l: 800,
                limiar_aviso: 80,
                limiar_critico: 95,
                ultima_recolha: null,
                sensor_id: null,
              },
            ],
            page: 1,
            limit: 20,
            total: 1,
          }),
        );
      }
      return Promise.resolve(respostaJson([]));
    });

    const res = await controller.listar({});
    expect(res.items[0].nivel_atual).toBeUndefined();
    expect(res.items[0].nivel_estado).toBeUndefined();
  });

  it('filtra por estados e exclui contentores sem nível', async () => {
    fetchSpy.mockImplementation((url: string) => {
      if (url.includes('/process/contentores')) {
        return Promise.resolve(
          respostaJson({
            items: [
              {
                id: 'C1',
                zona: 'Z1',
                localizacao: [37.7, -25.6],
                capacidade_l: 1000,
                limiar_aviso: 80,
                limiar_critico: 95,
                ultima_recolha: null,
                sensor_id: 'S1',
              },
              {
                id: 'C2',
                zona: 'Z1',
                localizacao: [37.7, -25.6],
                capacidade_l: 1000,
                limiar_aviso: 80,
                limiar_critico: 95,
                ultima_recolha: null,
                sensor_id: null,
              },
            ],
            page: 1,
            limit: 100,
            total: 2,
          }),
        );
      }
      return Promise.resolve(
        respostaJson([
          {
            id: 'C1',
            nivel_atual: 96,
            nivel_estado: 'CRITICO',
            sensor_id: 'S1',
          },
        ]),
      );
    });

    const res = await controller.listar({ estado: 'AVISO,CRITICO' });
    expect(res.total).toBe(1);
    expect(res.items.map((c) => c.id)).toEqual(['C1']);
  });

  it.each([
    { estado: 'CHEIO' },
    { page: '0' },
    { limit: '101' },
    { limit: 'abc' },
    { estado: ['AVISO'] },
  ])('recusa %j com 400', async (query) => {
    await expect(controller.listar(query)).rejects.toThrow(BadRequestException);
  });

  it('dá 502 quando a Monitorização não responde', async () => {
    fetchSpy.mockImplementation((url: string) =>
      url.includes('/process/contentores')
        ? Promise.resolve(
            respostaJson({ items: [], page: 1, limit: 20, total: 0 }),
          )
        : Promise.reject(new TypeError('fetch failed')),
    );

    await expect(controller.listar({})).rejects.toThrow(BadGatewayException);
  });

  it('dá 502 quando o core não responde', async () => {
    fetchSpy.mockImplementation((url: string) =>
      url.includes('/process/contentores')
        ? Promise.reject(new TypeError('fetch failed'))
        : Promise.resolve(respostaJson([])),
    );

    await expect(controller.listar({})).rejects.toThrow(BadGatewayException);
  });

  it('reencaminha o erro de um serviço com estado e mensagem', async () => {
    fetchSpy.mockImplementation((url: string) =>
      url.includes('/process/contentores')
        ? Promise.resolve(
            respostaJson({ message: 'Token de serviço inválido.' }, 401),
          )
        : Promise.resolve(respostaJson([])),
    );

    const erro = await controller.listar({}).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(HttpException);
    expect((erro as HttpException).getStatus()).toBe(401);
    expect((erro as HttpException).message).toBe('Token de serviço inválido.');
  });
});
