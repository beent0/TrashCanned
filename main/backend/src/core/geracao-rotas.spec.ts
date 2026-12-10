import { ConflictException, HttpException, Logger } from '@nestjs/common';
import { RotaEstado } from '@prisma/client';
import {
  ClienteRotas,
  ContentorElegivel,
  GeracaoRotas,
  PublicadorRotas,
} from './geracao-rotas';
import { RotaDoDia } from './gravacao-rotas';
import { PedidoOtimizacao, RespostaOtimizacao } from './otimizacao-ors';
import { Coordenadas } from './rotas-util';
import { DepositoDto, RotaCreateDto, RotaDto } from './rotas.types';

// Winter: 2026-12-08 09:00 UTC is 08:00 in the Azores, same day.
const AGORA = new Date('2026-12-08T09:00:00Z');

const DEPOSITO_PD: DepositoDto = {
  id: 1,
  nome: 'Depósito Central de Ponta Delgada',
  localizacao: [37.7445, -25.652],
};

const contentor = (
  id: string,
  localizacao: Coordenadas,
  nivel_estado: 'AVISO' | 'CRITICO' = 'AVISO',
): ContentorElegivel => ({ id, localizacao, nivel_estado });

class ClienteEmMemoria implements ClienteRotas {
  elegiveis: ContentorElegivel[] = [];
  pendentes: string[] = [];
  // Bins pending only because of the requested day's own route.
  pendentesDaRotaDoDia: string[] = [];
  depositosGuardados: DepositoDto[] = [DEPOSITO_PD];
  rotasExistentes: { data: string; deposito_id: number; estado: RotaEstado }[] =
    [];
  respostaOrs: RespostaOtimizacao | null = null;
  pedidosOrs: PedidoOtimizacao[] = [];
  gravadas: RotaCreateDto[] = [];
  erroAoGravar?: Error;

  contentoresElegiveis() {
    return Promise.resolve(this.elegiveis);
  }
  contentoresPendentes(ignorar?: RotaDoDia) {
    return Promise.resolve(
      ignorar
        ? this.pendentes
        : [...this.pendentes, ...this.pendentesDaRotaDoDia],
    );
  }
  depositos() {
    return Promise.resolve(this.depositosGuardados);
  }
  deposito(id: number) {
    return Promise.resolve(
      this.depositosGuardados.find((d) => d.id === id) ?? null,
    );
  }
  estadoRota(data: string, depositoId: number) {
    return Promise.resolve(
      this.rotasExistentes.find(
        (r) => r.data === data && r.deposito_id === depositoId,
      )?.estado ?? null,
    );
  }
  otimizar(pedido: PedidoOtimizacao) {
    this.pedidosOrs.push(pedido);
    return Promise.resolve(this.respostaOrs);
  }
  substituicoes: (boolean | undefined)[] = [];
  gravar(rota: RotaCreateDto): Promise<RotaDto> {
    this.substituicoes.push(rota.substituir);
    if (this.erroAoGravar) return Promise.reject(this.erroAoGravar);
    this.gravadas.push(rota);
    return Promise.resolve({
      id: 42,
      data: rota.data,
      estado: RotaEstado.GERADA,
      deposito_id: rota.deposito_id,
      supervisor_id: null,
      operador_id: null,
      otimizada: rota.otimizada,
      distancia_estimada_km: rota.distancia_estimada_km,
      duracao_estimada_min: rota.duracao_estimada_min ?? null,
      hora_inicio: null,
      hora_fim: null,
      paragens: rota.paragens.map((p, i) => ({
        id: 100 + i,
        ordem: p.ordem,
        contentor_id: p.contentor_id,
        recolhida: false,
      })),
    });
  }
}

class PublicadorFalso implements PublicadorRotas {
  eventos: RotaDto[] = [];
  erro?: Error;
  publicarRotaGerada(evento: RotaDto) {
    if (this.erro) return Promise.reject(this.erro);
    this.eventos.push(evento);
    return Promise.resolve();
  }
}

describe('GeracaoRotas', () => {
  let cliente: ClienteEmMemoria;
  let publicador: PublicadorFalso;
  let geracao: GeracaoRotas;

  beforeAll(() => {
    Logger.overrideLogger(false);
  });
  afterAll(() => {
    Logger.overrideLogger(['log', 'error', 'warn']);
  });

  beforeEach(() => {
    cliente = new ClienteEmMemoria();
    publicador = new PublicadorFalso();
    geracao = new GeracaoRotas(cliente, publicador, () => AGORA);
  });

  it('saves the ORS order, km and minutes as an optimised route and announces it', async () => {
    cliente.elegiveis = [
      contentor('Dumpster_01', [37.739612, -25.668739]),
      contentor('Dumpster_03', [37.74389, -25.57314], 'CRITICO'),
    ];
    cliente.respostaOrs = {
      distancia_total_km: 24.62,
      duracao_total_min: 48,
      sequencia_paragens: [
        { contentor_id: 'Dumpster_03', ordem: 1 },
        { contentor_id: 'Dumpster_01', ordem: 2 },
      ],
    };

    const resultado = await geracao.gerar({ origem: 'manual' });

    expect(cliente.gravadas).toEqual([
      {
        data: '2026-12-08',
        deposito_id: 1,
        substituir: true,
        otimizada: true,
        distancia_estimada_km: 24.62,
        duracao_estimada_min: 48,
        paragens: [
          { contentor_id: 'Dumpster_03', ordem: 1 },
          { contentor_id: 'Dumpster_01', ordem: 2 },
        ],
      },
    ]);
    expect(resultado).toMatchObject({ gerada: true, rota: { id: 42 } });
    // Decision 20: route events carry the full Rota, as REST returns it.
    expect(publicador.eventos).toEqual([
      {
        id: 42,
        data: '2026-12-08',
        estado: 'GERADA',
        deposito_id: 1,
        supervisor_id: null,
        operador_id: null,
        otimizada: true,
        distancia_estimada_km: 24.62,
        duracao_estimada_min: 48,
        hora_inicio: null,
        hora_fim: null,
        paragens: [
          { id: 100, ordem: 1, contentor_id: 'Dumpster_03', recolhida: false },
          { id: 101, ordem: 2, contentor_id: 'Dumpster_01', recolhida: false },
        ],
      },
    ]);
  });

  it('sends critical bins to the optimiser with priority 100 and the rest with 0', async () => {
    cliente.elegiveis = [
      contentor('Dumpster_01', [37.739612, -25.668739], 'AVISO'),
      contentor('Dumpster_03', [37.74389, -25.57314], 'CRITICO'),
    ];

    await geracao.gerar({ origem: 'manual' });

    expect(cliente.pedidosOrs).toEqual([
      {
        ponto_partida: [37.7445, -25.652],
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
      },
    ]);
  });

  describe('when ORS is unavailable', () => {
    // On the equator 0.01 degree of longitude is 1.1119 km.
    beforeEach(() => {
      cliente.depositosGuardados = [
        { id: 1, nome: 'Equador', localizacao: [0, 0] },
      ];
      cliente.respostaOrs = null;
    });

    it('visits the nearest bin each time and counts the whole loop back to the depot', async () => {
      cliente.elegiveis = [
        contentor('C', [0, 0.02]),
        contentor('B', [0, 0.03]),
        contentor('A', [0, 0.01]),
      ];

      await geracao.gerar({ origem: 'manual' });

      // 0 -> 0.01 -> 0.02 -> 0.03 -> 0: 0.06 degree = 6.67 km.
      expect(cliente.gravadas[0]).toEqual({
        data: '2026-12-08',
        deposito_id: 1,
        substituir: true,
        otimizada: false,
        distancia_estimada_km: 6.67,
        duracao_estimada_min: null,
        paragens: [
          { contentor_id: 'A', ordem: 1 },
          { contentor_id: 'C', ordem: 2 },
          { contentor_id: 'B', ordem: 3 },
        ],
      });
      expect(publicador.eventos[0]).toMatchObject({
        otimizada: false,
        duracao_estimada_min: null,
      });
      expect(publicador.eventos[0].paragens).toHaveLength(3);
    });

    it('breaks a tie by the lower bin id', async () => {
      cliente.elegiveis = [
        contentor('B', [0, 0.01]),
        contentor('A', [0, -0.01]),
      ];

      await geracao.gerar({ origem: 'manual' });

      // 0 -> A -> B -> 0: 0.01 + 0.02 + 0.01 = 0.04 degree = 4.45 km.
      expect(cliente.gravadas[0]).toMatchObject({
        distancia_estimada_km: 4.45,
        paragens: [
          { contentor_id: 'A', ordem: 1 },
          { contentor_id: 'B', ordem: 2 },
        ],
      });
    });
  });

  it('generates nothing when no bin has reached its warning threshold', async () => {
    cliente.elegiveis = [];

    await expect(geracao.gerar({ origem: 'manual' })).resolves.toEqual({
      gerada: false,
      motivo: 'sem_contentores',
    });
    expect(cliente.pedidosOrs).toEqual([]);
    expect(cliente.gravadas).toEqual([]);
    expect(publicador.eventos).toEqual([]);
  });

  it('leaves out bins still waiting on an approved or running route, before optimising', async () => {
    cliente.elegiveis = [
      contentor('Dumpster_01', [37.739612, -25.668739]),
      contentor('Dumpster_02', [37.73845, -25.66412]),
    ];
    cliente.pendentes = ['Dumpster_01'];

    await geracao.gerar({ origem: 'manual' });

    expect(
      cliente.pedidosOrs[0].contentores.map((c) => c.contentor_id),
    ).toEqual(['Dumpster_02']);
  });

  it('generates nothing when every eligible bin is pending elsewhere', async () => {
    cliente.elegiveis = [contentor('Dumpster_01', [37.739612, -25.668739])];
    cliente.pendentes = ['Dumpster_01'];

    await expect(geracao.gerar({ origem: 'manual' })).resolves.toEqual({
      gerada: false,
      motivo: 'sem_contentores',
    });
    expect(cliente.gravadas).toEqual([]);
  });

  describe('depot', () => {
    beforeEach(() => {
      cliente.elegiveis = [contentor('Dumpster_01', [37.739612, -25.668739])];
      cliente.depositosGuardados = [
        { id: 5, nome: 'Lagoa', localizacao: [37.74, -25.57] },
        { id: 2, nome: 'Ribeira Grande', localizacao: [37.82, -25.52] },
      ];
    });

    it('uses the depot with the lowest id when none is given', async () => {
      await geracao.gerar({ origem: 'temporizador' });

      expect(cliente.gravadas[0].deposito_id).toBe(2);
      expect(cliente.pedidosOrs[0].ponto_partida).toEqual([37.82, -25.52]);
    });

    it('uses the depot that was asked for', async () => {
      await geracao.gerar({ origem: 'manual', depositoId: 5 });

      expect(cliente.gravadas[0].deposito_id).toBe(5);
    });

    it('generates nothing for an unknown depot', async () => {
      await expect(
        geracao.gerar({ origem: 'manual', depositoId: 9 }),
      ).resolves.toEqual({ gerada: false, motivo: 'sem_deposito' });
      expect(cliente.gravadas).toEqual([]);
    });

    it('the job logs a missing depot as an error', async () => {
      cliente.depositosGuardados = [];
      const erros = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);

      await geracao.gerar({ origem: 'temporizador' });

      expect(erros).toHaveBeenCalledWith(
        expect.stringContaining('"motivo":"sem_deposito"'),
      );
      erros.mockRestore();
    });

    it('generates nothing when there is no depot at all', async () => {
      cliente.depositosGuardados = [];

      await expect(geracao.gerar({ origem: 'temporizador' })).resolves.toEqual({
        gerada: false,
        motivo: 'sem_deposito',
      });
    });
  });

  it('uses the date that was asked for instead of today', async () => {
    cliente.elegiveis = [contentor('Dumpster_01', [37.739612, -25.668739])];

    await geracao.gerar({ origem: 'manual', data: '2026-12-10' });

    expect(cliente.gravadas[0].data).toBe('2026-12-10');
  });

  it("dates the route with today's Azores day, not the UTC one", async () => {
    geracao = new GeracaoRotas(
      cliente,
      publicador,
      () => new Date('2026-12-08T00:30:00Z'),
    );
    cliente.elegiveis = [contentor('Dumpster_01', [37.739612, -25.668739])];

    await geracao.gerar({ origem: 'temporizador' });

    expect(cliente.gravadas[0].data).toBe('2026-12-07');
  });

  describe('scheduled run', () => {
    beforeEach(() => {
      cliente.elegiveis = [contentor('Dumpster_01', [37.739612, -25.668739])];
      cliente.rotasExistentes = [
        { data: '2026-12-08', deposito_id: 1, estado: RotaEstado.GERADA },
      ];
    });

    it('skips a day that already has a route, without calling ORS', async () => {
      await expect(geracao.gerar({ origem: 'temporizador' })).resolves.toEqual({
        gerada: false,
        motivo: 'rota_existente',
      });
      expect(cliente.pedidosOrs).toEqual([]);
      expect(cliente.gravadas).toEqual([]);
    });

    it('the job saves in create-only mode and a route saved meanwhile counts as existing', async () => {
      cliente.rotasExistentes = [];
      // As the HTTP client throws it: a plain HttpException with System's status.
      cliente.erroAoGravar = new HttpException('rota criada entretanto', 409);

      await expect(geracao.gerar({ origem: 'temporizador' })).resolves.toEqual({
        gerada: false,
        motivo: 'rota_existente',
      });
      expect(cliente.substituicoes).toEqual([false]);
      expect(publicador.eventos).toEqual([]);
    });

    it('the job counts bins that became pending during the save as nothing to collect', async () => {
      cliente.rotasExistentes = [];
      cliente.erroAoGravar = new HttpException('todos pendentes', 422);

      await expect(geracao.gerar({ origem: 'temporizador' })).resolves.toEqual({
        gerada: false,
        motivo: 'sem_contentores',
      });
    });

    it('a manual request still replaces a GERADA route', async () => {
      await geracao.gerar({ origem: 'manual' });

      expect(cliente.gravadas).toHaveLength(1);
    });

    it.each([RotaEstado.APROVADA, RotaEstado.EM_CURSO, RotaEstado.CONCLUIDA])(
      'a manual request gets 409 when the day route is %s, even if its bins are now pending',
      async (estado) => {
        cliente.rotasExistentes = [
          { data: '2026-12-08', deposito_id: 1, estado },
        ];
        cliente.pendentes = ['Dumpster_01'];

        await expect(
          geracao.gerar({ origem: 'manual' }),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(cliente.pedidosOrs).toEqual([]);
        expect(publicador.eventos).toEqual([]);
      },
    );
  });

  it('the 409 names the day as dd/mm/aaaa and the state in plain Portuguese', async () => {
    cliente.rotasExistentes = [
      { data: '2026-12-08', deposito_id: 1, estado: RotaEstado.EM_CURSO },
    ];

    await expect(geracao.gerar({ origem: 'manual' })).rejects.toThrow(
      'A rota de 08/12/2026 já está em curso e não pode ser substituída.',
    );
  });

  describe('test mode (ROTAS_TESTE=true)', () => {
    beforeEach(() => {
      process.env.ROTAS_TESTE = 'true';
      cliente.elegiveis = [contentor('Dumpster_01', [37.739612, -25.668739])];
    });
    afterEach(() => {
      delete process.env.ROTAS_TESTE;
    });

    it.each([RotaEstado.APROVADA, RotaEstado.EM_CURSO, RotaEstado.CONCLUIDA])(
      'a manual request replaces a %s route, its bins eligible again',
      async (estado) => {
        cliente.rotasExistentes = [
          { data: '2026-12-08', deposito_id: 1, estado },
        ];
        cliente.pendentesDaRotaDoDia = ['Dumpster_01'];

        await expect(
          geracao.gerar({ origem: 'manual' }),
        ).resolves.toMatchObject({ gerada: true });
        expect(cliente.gravadas[0].paragens).toEqual([
          { contentor_id: 'Dumpster_01', ordem: 1 },
        ]);
        expect(cliente.substituicoes).toEqual([true]);
      },
    );

    it('the job still skips a day that already has a route', async () => {
      cliente.rotasExistentes = [
        { data: '2026-12-08', deposito_id: 1, estado: RotaEstado.CONCLUIDA },
      ];

      await expect(geracao.gerar({ origem: 'temporizador' })).resolves.toEqual({
        gerada: false,
        motivo: 'rota_existente',
      });
    });

    it('any value other than true leaves test mode off', async () => {
      process.env.ROTAS_TESTE = '1';
      cliente.rotasExistentes = [
        { data: '2026-12-08', deposito_id: 1, estado: RotaEstado.CONCLUIDA },
      ];

      await expect(geracao.gerar({ origem: 'manual' })).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  it('still returns the saved route when announcing it fails', async () => {
    cliente.elegiveis = [contentor('Dumpster_01', [37.739612, -25.668739])];
    publicador.erro = new Error('broker em baixo');

    await expect(geracao.gerar({ origem: 'manual' })).resolves.toMatchObject({
      gerada: true,
      rota: { id: 42 },
    });
  });

  it('passes a 409 from the save through and announces nothing', async () => {
    cliente.elegiveis = [contentor('Dumpster_01', [37.739612, -25.668739])];
    cliente.erroAoGravar = new ConflictException('já APROVADA');

    await expect(geracao.gerar({ origem: 'manual' })).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(publicador.eventos).toEqual([]);
  });
});
