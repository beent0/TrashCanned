import { afterEach, describe, expect, it, vi } from 'vitest';
import { listarAlertasAbertos, mudarEstadoAlerta, SessaoExpirada } from './alertasApi';
import type { AlertaEvento } from './useEventosTempoReal';

const evento: AlertaEvento = {
  id: 7,
  tipo: 'CONTENTOR_CHEIO',
  estado: 'ATIVO',
  data: '2026-01-02T03:04:05.000Z',
  descricao: 'Contentor cheio',
  contentor_id: 'C-1',
  sensor_id: 'S-1',
  reconhecido_por_id: null,
  resolvido_por_id: null,
};

function responder(status: number, corpo: unknown) {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(corpo), { status }));
  vi.spyOn(globalThis, 'fetch').mockImplementation(fetchMock);
  return fetchMock;
}

afterEach(() => vi.restoreAllMocks());

describe('alertasApi', () => {
  it('lists open alerts with the bearer token and maps them', async () => {
    const f = responder(200, { total: 1, page: 1, limit: 100, items: [evento] });
    const lista = await listarAlertasAbertos('tok');
    expect(f).toHaveBeenCalledWith('/api/v1/exp/alertas?estado=ATIVO,RECONHECIDO&limit=100', {
      headers: { Authorization: 'Bearer tok' },
    });
    expect(lista).toEqual([
      {
        id: '7',
        tipo: 'CONTENTOR_CHEIO',
        estado: 'ATIVO',
        data: evento.data,
        descricao: 'Contentor cheio',
        contentor_id: 'C-1',
        sensor_id: 'S-1',
      },
    ]);
  });

  it.each([
    ['RECONHECIDO', 'reconhecer'],
    ['RESOLVIDO', 'resolver'],
  ] as const)('PATCHes %s to /%s and returns the mapped alert', async (estado, caminho) => {
    const f = responder(200, { ...evento, estado });
    const alerta = await mudarEstadoAlerta('tok', '7', estado);
    expect(f).toHaveBeenCalledWith(`/api/v1/exp/alertas/7/${caminho}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok' },
    });
    expect(alerta).toMatchObject({ id: '7', estado, data: evento.data });
  });

  it('reports 401 as session expired', async () => {
    responder(401, { message: 'x' });
    await expect(listarAlertasAbertos('tok')).rejects.toBeInstanceOf(SessaoExpirada);
    await expect(mudarEstadoAlerta('tok', '7', 'RESOLVIDO')).rejects.toBeInstanceOf(SessaoExpirada);
  });

  it('carries the API message on other errors', async () => {
    responder(409, { message: 'Alerta já resolvido.' });
    await expect(mudarEstadoAlerta('tok', '7', 'RECONHECIDO')).rejects.toThrow('Alerta já resolvido.');
  });
});
