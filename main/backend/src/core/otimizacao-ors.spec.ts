import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  OtimizacaoOrs,
  PedidoDirecoes,
  PedidoOtimizacao,
} from './otimizacao-ors';
import { SystemOtimizacaoController } from './system-otimizacao.controller';

const DEPOSITO: [number, number] = [37.7445, -25.652];

const PEDIDO: PedidoOtimizacao = {
  ponto_partida: DEPOSITO,
  contentores: [
    {
      contentor_id: 'Dumpster_01',
      localizacao: [37.739612, -25.668739],
      prioridade: 0,
    },
    {
      contentor_id: 'Dumpster_03',
      localizacao: [37.74389, -25.57314],
      prioridade: 100,
    },
  ],
};

describe('OtimizacaoOrs', () => {
  const chaveOriginal = process.env.ORS_API_KEY;
  let fetchSpy: jest.SpyInstance;
  const adaptador = new OtimizacaoOrs();

  beforeEach(() => {
    process.env.ORS_API_KEY = 'chave-teste';
    fetchSpy = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
    if (chaveOriginal === undefined) delete process.env.ORS_API_KEY;
    else process.env.ORS_API_KEY = chaveOriginal;
  });

  it('without ORS_API_KEY answers 503 and never calls ORS', async () => {
    delete process.env.ORS_API_KEY;

    await expect(adaptador.calcular(PEDIDO)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('asks VROOM for a truck loop from the depot, in [lng, lat], with each bin priority', async () => {
    fetchSpy.mockResolvedValue(respostaOrs(RESPOSTA_VROOM));

    await adaptador.calcular(PEDIDO);

    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.heigit.org/vroom/v0');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'chave-teste',
    );
    const corpo = JSON.parse(init.body as string) as {
      vehicles: unknown;
      jobs: unknown;
    };
    expect(corpo.vehicles).toEqual([
      {
        id: 1,
        profile: 'driving-hgv',
        start: [-25.652, 37.7445],
        end: [-25.652, 37.7445],
      },
    ]);
    expect(corpo.jobs).toEqual([
      { id: 1, location: [-25.668739, 37.739612], priority: 0 },
      { id: 2, location: [-25.57314, 37.74389], priority: 100 },
    ]);
  });

  it('turns the VROOM route into ordered stops, km and minutes', async () => {
    fetchSpy.mockResolvedValue(respostaOrs(RESPOSTA_VROOM));

    await expect(adaptador.calcular(PEDIDO)).resolves.toEqual({
      distancia_total_km: 24.62,
      duracao_total_min: 48,
      sequencia_paragens: [
        { contentor_id: 'Dumpster_03', ordem: 1 },
        { contentor_id: 'Dumpster_01', ordem: 2 },
      ],
    });
  });

  it.each([
    ['a 5xx', () => Promise.resolve(respostaOrs({ error: 'boom' }, 502))],
    [
      'a 4xx (bad key, quota, too many bins)',
      () => Promise.resolve(respostaOrs({ error: 'quota' }, 403)),
    ],
    [
      'a timeout',
      () => Promise.reject(new DOMException('timeout', 'TimeoutError')),
    ],
    ['a network error', () => Promise.reject(new TypeError('fetch failed'))],
    [
      'unreadable JSON',
      () =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.reject(new SyntaxError('x')),
        }),
    ],
    [
      'a route without distance',
      () =>
        Promise.resolve(
          respostaOrs({
            ...RESPOSTA_VROOM,
            routes: [{ ...RESPOSTA_VROOM.routes[0], distance: undefined }],
          }),
        ),
    ],
    [
      'unassigned bins',
      () =>
        Promise.resolve(
          respostaOrs({
            ...RESPOSTA_VROOM,
            unassigned: [{ id: 1 }],
            routes: [
              {
                ...RESPOSTA_VROOM.routes[0],
                steps: [
                  { type: 'start' },
                  { type: 'job', job: 2 },
                  { type: 'end' },
                ],
              },
            ],
          }),
        ),
    ],
    [
      'an unknown job id',
      () =>
        Promise.resolve(
          respostaOrs({
            ...RESPOSTA_VROOM,
            routes: [
              {
                ...RESPOSTA_VROOM.routes[0],
                steps: [
                  { type: 'job', job: 2 },
                  { type: 'job', job: 7 },
                ],
              },
            ],
          }),
        ),
    ],
  ])('turns %s into a 503', async (_caso, resposta) => {
    fetchSpy.mockImplementation(resposta);

    await expect(adaptador.calcular(PEDIDO)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

// VROOM visits job 2 (Dumpster_03) first: 24 617 m, 2 890 s.
const RESPOSTA_VROOM = {
  code: 0,
  summary: { cost: 2890, unassigned: 0, distance: 24617, duration: 2890 },
  unassigned: [],
  routes: [
    {
      vehicle: 1,
      distance: 24617,
      duration: 2890,
      steps: [
        { type: 'start' },
        { type: 'job', job: 2 },
        { type: 'job', job: 1 },
        { type: 'end' },
      ],
    },
  ],
};

function respostaOrs(corpo: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(corpo),
  };
}

const PEDIDO_DIRECOES: PedidoDirecoes = {
  ponto_partida: DEPOSITO,
  paragens: [
    [37.739612, -25.668739],
    [37.74389, -25.57314],
  ],
};

// ORS /geojson answers a FeatureCollection: one LineString in [lng, lat].
const RESPOSTA_DIRECOES = {
  type: 'FeatureCollection',
  features: [
    {
      geometry: {
        type: 'LineString',
        coordinates: [
          [-25.652, 37.7445],
          [-25.6601, 37.7412],
          [-25.652, 37.7445],
        ],
      },
      properties: { summary: { distance: 18432, duration: 1520 } },
    },
  ],
};

const TRAJETO_DIRECOES = [
  [37.7445, -25.652],
  [37.7412, -25.6601],
  [37.7445, -25.652],
];

describe('OtimizacaoOrs.direcoes (KAN-91)', () => {
  const chaveOriginal = process.env.ORS_API_KEY;
  let fetchSpy: jest.SpyInstance;
  const adaptador = new OtimizacaoOrs();
  const controller = new SystemOtimizacaoController(adaptador);

  beforeEach(() => {
    process.env.ORS_API_KEY = 'chave-teste';
    fetchSpy = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
    if (chaveOriginal === undefined) delete process.env.ORS_API_KEY;
    else process.env.ORS_API_KEY = chaveOriginal;
  });

  it('without ORS_API_KEY answers 503 and never calls ORS', async () => {
    delete process.env.ORS_API_KEY;

    await expect(adaptador.direcoes(PEDIDO_DIRECOES)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('asks ORS /v2/directions/driving-hgv/geojson for the closed loop in [lng, lat] order', async () => {
    fetchSpy.mockResolvedValue(respostaOrs(RESPOSTA_DIRECOES));

    await adaptador.direcoes(PEDIDO_DIRECOES);

    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://api.heigit.org/openrouteservice/v2/directions/driving-hgv/geojson',
    );
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'chave-teste',
    );
    expect(JSON.parse(init.body as string)).toEqual({
      coordinates: [
        [-25.652, 37.7445],
        [-25.668739, 37.739612],
        [-25.57314, 37.74389],
        [-25.652, 37.7445],
      ],
      instructions: false,
    });
  });

  it('converts the summary into km and integer minutes and the line into [lat, lng] points (KAN-110)', async () => {
    fetchSpy.mockResolvedValue(respostaOrs(RESPOSTA_DIRECOES));

    await expect(adaptador.direcoes(PEDIDO_DIRECOES)).resolves.toEqual({
      distancia_total_km: 18.43,
      duracao_total_min: 25,
      coordenadas: TRAJETO_DIRECOES,
    });
  });

  it('answers 503 without calling ORS when the loop has more than 50 waypoints (KAN-110)', async () => {
    const paragens = Array.from({ length: 49 }, (_, i): [number, number] => [
      37.7 + i / 1000,
      -25.6,
    ]);

    await expect(
      adaptador.direcoes({ ponto_partida: DEPOSITO, paragens }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['a 5xx', () => Promise.resolve(respostaOrs({ error: 'boom' }, 502))],
    ['a 4xx', () => Promise.resolve(respostaOrs({ error: 'quota' }, 403))],
    [
      'a timeout',
      () => Promise.reject(new DOMException('timeout', 'TimeoutError')),
    ],
    ['a network error', () => Promise.reject(new TypeError('fetch failed'))],
    [
      'unreadable JSON',
      () =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.reject(new SyntaxError('x')),
        }),
    ],
    [
      'a route without summary',
      () =>
        Promise.resolve(
          respostaOrs({
            features: [{ geometry: RESPOSTA_DIRECOES.features[0].geometry }],
          }),
        ),
    ],
    [
      'a route without a line',
      () =>
        Promise.resolve(
          respostaOrs({
            features: [
              { properties: RESPOSTA_DIRECOES.features[0].properties },
            ],
          }),
        ),
    ],
  ])('turns %s into a 503', async (_caso, resposta) => {
    fetchSpy.mockImplementation(resposta);

    await expect(adaptador.direcoes(PEDIDO_DIRECOES)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('SystemOtimizacaoController validates ponto_partida and paragens[] with 400 and delegates valid requests', async () => {
    expect(() =>
      controller.direcoes({ ponto_partida: DEPOSITO, paragens: [] }),
    ).toThrow(BadRequestException);
    expect(() => controller.direcoes({ paragens: [[37.7, -25.6]] })).toThrow(
      BadRequestException,
    );

    fetchSpy.mockResolvedValue(respostaOrs(RESPOSTA_DIRECOES));
    await expect(controller.direcoes(PEDIDO_DIRECOES)).resolves.toEqual({
      distancia_total_km: 18.43,
      duracao_total_min: 25,
      coordenadas: TRAJETO_DIRECOES,
    });
  });
});
