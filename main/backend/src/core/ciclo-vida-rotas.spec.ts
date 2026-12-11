import { HttpException, Logger } from '@nestjs/common';
import { RotaEstado } from '@prisma/client';
import {
  CicloVidaRotas,
  ClienteCicloVidaRotas,
  ContentorRota,
  PublicadorCicloVidaRotas,
  RecolhaRegistadaEvento,
} from './ciclo-vida-rotas';
import {
  AtualizacaoRotaDto,
  DepositoDto,
  NovaRecolhaDto,
  RecolhaInseridaDto,
  RotaDto,
  SubstituicaoParagensDto,
} from './rotas.types';
import { PedidoDirecoes, RespostaDirecoes } from './otimizacao-ors';

// Winter: 2026-12-08 09:00 UTC is 08:00 in the Azores, same day.
const AGORA = new Date('2026-12-08T09:00:00Z');

const DEPOSITO_PD: DepositoDto = {
  id: 1,
  nome: 'Depósito Central de Ponta Delgada',
  localizacao: [37.7445, -25.652],
};

const rotaBase = (alteracoes: Partial<RotaDto> = {}): RotaDto => ({
  id: 18,
  data: '2026-12-08',
  estado: RotaEstado.GERADA,
  deposito_id: 1,
  supervisor_id: null,
  operador_id: null,
  otimizada: true,
  distancia_estimada_km: 12.5,
  duracao_estimada_min: 30,
  hora_inicio: null,
  hora_fim: null,
  paragens: [
    { id: 51, ordem: 1, contentor_id: 'Dumpster_01', recolhida: false },
    { id: 52, ordem: 2, contentor_id: 'Dumpster_02', recolhida: false },
  ],
  ...alteracoes,
});

// Stands in for the System API: keeps routes in memory and applies writes the
// way System does, so the lifecycle is observed through what it returns.
class ClienteEmMemoria implements ClienteCicloVidaRotas {
  rotas = new Map<number, RotaDto>();
  contentores = new Map<string, ContentorRota>();
  depositos: DepositoDto[] = [DEPOSITO_PD];
  pendentes: string[] = [];
  atualizacoes: { id: number; alteracao: AtualizacaoRotaDto }[] = [];
  substituicoes: { id: number; pedido: SubstituicaoParagensDto }[] = [];
  recolhas: { rotaId: number; paragemId: number; pedido: NovaRecolhaDto }[] =
    [];
  // Sensor attached to each container, as System reads it with the pickup.
  sensores: Record<string, string> = {};
  erroAoEscrever?: Error;
  respostaDirecoes: RespostaDirecoes | null = null;
  pedidosDirecoes: PedidoDirecoes[] = [];

  direcoes(pedido: PedidoDirecoes) {
    this.pedidosDirecoes.push(pedido);
    return Promise.resolve(this.respostaDirecoes);
  }

  guardar(rota: RotaDto) {
    this.rotas.set(rota.id, structuredClone(rota));
  }

  rota(id: number) {
    const rota = this.rotas.get(id);
    return Promise.resolve(rota ? structuredClone(rota) : null);
  }
  rotasEmCurso(operadorId: number) {
    return Promise.resolve(
      [...this.rotas.values()].filter(
        (r) => r.estado === RotaEstado.EM_CURSO && r.operador_id === operadorId,
      ),
    );
  }
  contentor(id: string) {
    return Promise.resolve(this.contentores.get(id) ?? null);
  }
  deposito(id: number) {
    return Promise.resolve(this.depositos.find((d) => d.id === id) ?? null);
  }
  contentoresPendentes() {
    return Promise.resolve(this.pendentes);
  }
  atualizarRota(id: number, alteracao: AtualizacaoRotaDto) {
    if (this.erroAoEscrever) return Promise.reject(this.erroAoEscrever);
    this.atualizacoes.push({ id, alteracao });
    const rota = { ...this.rotas.get(id)!, ...alteracao };
    this.guardar(rota);
    return this.rota(id) as Promise<RotaDto>;
  }
  substituirParagens(id: number, pedido: SubstituicaoParagensDto) {
    if (this.erroAoEscrever) return Promise.reject(this.erroAoEscrever);
    this.substituicoes.push({ id, pedido });
    const rota = this.rotas.get(id)!;
    this.guardar({
      ...rota,
      otimizada: pedido.otimizada,
      distancia_estimada_km: pedido.distancia_estimada_km,
      duracao_estimada_min: pedido.duracao_estimada_min ?? null,
      paragens: pedido.paragens.map((p, i) => ({
        id: 200 + i,
        ordem: p.ordem,
        contentor_id: p.contentor_id,
        recolhida: false,
      })),
    });
    return this.rota(id) as Promise<RotaDto>;
  }
  inserirRecolha(rotaId: number, paragemId: number, pedido: NovaRecolhaDto) {
    if (this.erroAoEscrever) return Promise.reject(this.erroAoEscrever);
    this.recolhas.push({ rotaId, paragemId, pedido });
    const rota = this.rotas.get(rotaId)!;
    const paragens = rota.paragens.map((p) =>
      p.id === paragemId ? { ...p, recolhida: true } : p,
    );
    const concluida = paragens.every((p) => p.recolhida);
    this.guardar({
      ...rota,
      paragens,
      ...(concluida
        ? { estado: RotaEstado.CONCLUIDA, hora_fim: pedido.data_hora }
        : {}),
    });
    const contentorId = rota.paragens.find(
      (p) => p.id === paragemId,
    )!.contentor_id;
    const recolha: RecolhaInseridaDto = {
      id: 88,
      paragem_id: paragemId,
      operador_id: pedido.operador_id,
      data_hora: pedido.data_hora,
      observacoes: pedido.observacoes ?? null,
      rota_concluida: concluida,
      sensor_id: this.sensores[contentorId] ?? null,
    };
    return Promise.resolve(recolha);
  }
}

class PublicadorFalso implements PublicadorCicloVidaRotas {
  eventos: (
    | { topico: 'rota.atualizada'; payload: RotaDto }
    | { topico: 'recolha.registada'; payload: RecolhaRegistadaEvento }
  )[] = [];
  erro?: Error;
  publicarRotaAtualizada(rota: RotaDto) {
    if (this.erro) return Promise.reject(this.erro);
    this.eventos.push({ topico: 'rota.atualizada', payload: rota });
    return Promise.resolve();
  }
  publicarRecolhaRegistada(evento: RecolhaRegistadaEvento) {
    if (this.erro) return Promise.reject(this.erro);
    this.eventos.push({ topico: 'recolha.registada', payload: evento });
    return Promise.resolve();
  }
}

const estado = async (promessa: Promise<unknown>): Promise<number> => {
  try {
    await promessa;
  } catch (erro) {
    if (erro instanceof HttpException) return erro.getStatus();
    throw erro;
  }
  throw new Error('expected an HttpException');
};

describe('CicloVidaRotas', () => {
  let cliente: ClienteEmMemoria;
  let publicador: PublicadorFalso;
  let ciclo: CicloVidaRotas;
  let agora: Date;

  beforeAll(() => {
    Logger.overrideLogger(false);
  });
  afterAll(() => {
    Logger.overrideLogger(['log', 'error', 'warn']);
  });

  beforeEach(() => {
    cliente = new ClienteEmMemoria();
    publicador = new PublicadorFalso();
    agora = AGORA;
    ciclo = new CicloVidaRotas(cliente, publicador, () => agora);
  });

  describe('aprovar', () => {
    it('approves a GERADA route for the operator, records the supervisor and announces it', async () => {
      cliente.guardar(rotaBase());

      const rota = await ciclo.aprovar(18, { operadorId: 12, supervisorId: 3 });

      expect(rota).toMatchObject({
        id: 18,
        estado: RotaEstado.APROVADA,
        operador_id: 12,
        supervisor_id: 3,
      });
      expect(publicador.eventos).toEqual([
        { topico: 'rota.atualizada', payload: rota },
      ]);
    });

    it('answers 404 for a route that does not exist', async () => {
      expect(
        await estado(ciclo.aprovar(99, { operadorId: 12, supervisorId: 3 })),
      ).toBe(404);
    });

    it.each([RotaEstado.APROVADA, RotaEstado.EM_CURSO, RotaEstado.CONCLUIDA])(
      'answers 422 for a route that is %s, without writing or announcing',
      async (atual) => {
        cliente.guardar(rotaBase({ estado: atual, operador_id: 7 }));

        expect(
          await estado(ciclo.aprovar(18, { operadorId: 12, supervisorId: 3 })),
        ).toBe(422);
        expect(cliente.atualizacoes).toEqual([]);
        expect(publicador.eventos).toEqual([]);
      },
    );

    it.each([409, 422])(
      'passes on System refusing the approval with %i, without announcing',
      async (codigo) => {
        // 409: approved meanwhile; 422: not an active OPERADOR.
        cliente.guardar(rotaBase());
        cliente.erroAoEscrever = new HttpException('System', codigo);

        expect(
          await estado(ciclo.aprovar(18, { operadorId: 12, supervisorId: 3 })),
        ).toBe(codigo);
        expect(publicador.eventos).toEqual([]);
      },
    );

    it('still returns the approved route when the announcement fails', async () => {
      cliente.guardar(rotaBase());
      publicador.erro = new Error('broker down');

      const rota = await ciclo.aprovar(18, { operadorId: 12, supervisorId: 3 });

      expect(rota.estado).toBe(RotaEstado.APROVADA);
    });
  });

  describe('ajustar', () => {
    // On the equator one degree of longitude is 2π·6371/360 = 111.19 km.
    beforeEach(() => {
      cliente.depositos = [{ ...DEPOSITO_PD, localizacao: [0, 0] }];
      for (const [id, longitude] of [
        ['A', 1],
        ['B', 2],
        ['C', 3],
      ] as const) {
        cliente.contentores.set(id, { id, localizacao: [0, longitude] });
      }
    });

    it("keeps the supervisor's order, uses ORS road distance and duration when available and announces it", async () => {
      cliente.guardar(rotaBase());
      cliente.respostaDirecoes = {
        distancia_total_km: 942.3,
        duracao_total_min: 615,
        coordenadas: [],
      };

      const rota = await ciclo.ajustar(18, [
        { contentor_id: 'B', ordem: 9 },
        { contentor_id: 'C', ordem: 5 },
        { contentor_id: 'A', ordem: 7 },
      ]);

      expect(cliente.pedidosDirecoes).toEqual([
        {
          ponto_partida: [0, 0],
          paragens: [
            [0, 3],
            [0, 1],
            [0, 2],
          ],
        },
      ]);
      expect(cliente.substituicoes).toEqual([
        {
          id: 18,
          pedido: {
            paragens: [
              { contentor_id: 'C', ordem: 1 },
              { contentor_id: 'A', ordem: 2 },
              { contentor_id: 'B', ordem: 3 },
            ],
            distancia_estimada_km: 942.3,
            otimizada: false,
            duracao_estimada_min: 615,
          },
        },
      ]);
      expect(rota).toMatchObject({
        estado: RotaEstado.GERADA,
        otimizada: false,
        distancia_estimada_km: 942.3,
        duracao_estimada_min: 615,
      });
      expect(publicador.eventos).toEqual([
        { topico: 'rota.atualizada', payload: rota },
      ]);
    });

    it('falls back to straight-line distance when ORS /directions is unavailable', async () => {
      cliente.guardar(rotaBase());
      cliente.respostaDirecoes = null;

      const rota = await ciclo.ajustar(18, [
        { contentor_id: 'B', ordem: 9 },
        { contentor_id: 'C', ordem: 5 },
        { contentor_id: 'A', ordem: 7 },
      ]);

      expect(cliente.pedidosDirecoes).toHaveLength(1);
      // Depot → C → A → B → depot: 3 + 2 + 1 + 2 = 8 degrees = 889.56 km.
      expect(cliente.substituicoes).toEqual([
        {
          id: 18,
          pedido: {
            paragens: [
              { contentor_id: 'C', ordem: 1 },
              { contentor_id: 'A', ordem: 2 },
              { contentor_id: 'B', ordem: 3 },
            ],
            distancia_estimada_km: 889.56,
            otimizada: false,
            duracao_estimada_min: null,
          },
        },
      ]);
      expect(rota).toMatchObject({
        estado: RotaEstado.GERADA,
        otimizada: false,
        distancia_estimada_km: 889.56,
        duracao_estimada_min: null,
      });
      expect(publicador.eventos).toEqual([
        { topico: 'rota.atualizada', payload: rota },
      ]);
    });

    const recusaAjuste = async (paragens: unknown, rota = rotaBase()) => {
      cliente.guardar(rota);
      const erro = await ciclo.ajustar(18, paragens).then(
        () => {
          throw new Error('expected an HttpException');
        },
        (e: unknown) => e,
      );
      expect(cliente.pedidosDirecoes).toEqual([]);
      expect(cliente.substituicoes).toEqual([]);
      expect(publicador.eventos).toEqual([]);
      if (!(erro instanceof HttpException)) throw erro;
      return erro;
    };

    it('answers 404 for a route that does not exist', async () => {
      expect(
        await estado(ciclo.ajustar(99, [{ contentor_id: 'A', ordem: 1 }])),
      ).toBe(404);
    });

    it.each([RotaEstado.APROVADA, RotaEstado.EM_CURSO, RotaEstado.CONCLUIDA])(
      'answers 422 for a route that is %s',
      async (atual) => {
        const erro = await recusaAjuste(
          [{ contentor_id: 'A', ordem: 1 }],
          rotaBase({ estado: atual, operador_id: 12 }),
        );
        expect(erro.getStatus()).toBe(422);
      },
    );

    it.each([
      ['no stops', []],
      ['not a list', { contentor_id: 'A', ordem: 1 }],
      [
        'a container twice',
        [
          { contentor_id: 'A', ordem: 1 },
          { contentor_id: 'A', ordem: 2 },
        ],
      ],
      [
        'an ordem that is not a positive integer',
        [{ contentor_id: 'A', ordem: 0 }],
      ],
      ['a contentor_id that is not text', [{ contentor_id: 7, ordem: 1 }]],
    ])('answers 400 for %s', async (_caso, paragens) => {
      expect((await recusaAjuste(paragens)).getStatus()).toBe(400);
    });

    it('answers 422 naming the containers that do not exist', async () => {
      const erro = await recusaAjuste([
        { contentor_id: 'A', ordem: 1 },
        { contentor_id: 'X', ordem: 2 },
        { contentor_id: 'Y', ordem: 3 },
      ]);
      expect(erro.getStatus()).toBe(422);
      expect(erro.message).toContain('X, Y');
    });

    it('answers 422 naming the containers already on another active route', async () => {
      cliente.pendentes = ['B', 'C', 'Z'];
      const erro = await recusaAjuste([
        { contentor_id: 'A', ordem: 1 },
        { contentor_id: 'B', ordem: 2 },
        { contentor_id: 'C', ordem: 3 },
      ]);
      expect(erro.getStatus()).toBe(422);
      expect(erro.message).toContain('B, C');
    });

    it('passes on 409 when System finds the route no longer GERADA', async () => {
      cliente.guardar(rotaBase());
      cliente.erroAoEscrever = new HttpException('System', 409);

      expect(
        await estado(ciclo.ajustar(18, [{ contentor_id: 'A', ordem: 1 }])),
      ).toBe(409);
      expect(publicador.eventos).toEqual([]);
    });
  });

  describe('iniciar', () => {
    const aprovada = (alteracoes: Partial<RotaDto> = {}) =>
      rotaBase({
        estado: RotaEstado.APROVADA,
        operador_id: 12,
        supervisor_id: 3,
        ...alteracoes,
      });

    it("starts the operator's approved route today, stamps hora_inicio and announces it", async () => {
      cliente.guardar(aprovada());

      const rota = await ciclo.iniciar(18, { operadorId: 12 });

      expect(rota).toMatchObject({
        estado: RotaEstado.EM_CURSO,
        hora_inicio: '2026-12-08T09:00:00.000Z',
      });
      expect(publicador.eventos).toEqual([
        { topico: 'rota.atualizada', payload: rota },
      ]);
    });

    it('answers 422 when the operator is not the one assigned, without writing', async () => {
      cliente.guardar(aprovada());

      expect(await estado(ciclo.iniciar(18, { operadorId: 13 }))).toBe(422);
      expect(cliente.atualizacoes).toEqual([]);
    });

    it.each([RotaEstado.EM_CURSO, RotaEstado.CONCLUIDA])(
      'answers 422 for a route that is %s',
      async (atual) => {
        cliente.guardar(aprovada({ estado: atual }));

        expect(await estado(ciclo.iniciar(18, { operadorId: 12 }))).toBe(422);
        expect(cliente.atualizacoes).toEqual([]);
      },
    );

    it.each(['2026-12-07', '2026-12-09'])(
      'answers 422 for a route dated %s when today in the Azores is 2026-12-08',
      async (data) => {
        cliente.guardar(aprovada({ data }));

        expect(await estado(ciclo.iniciar(18, { operadorId: 12 }))).toBe(422);
        expect(cliente.atualizacoes).toEqual([]);
      },
    );

    it('uses the Azores day: at 23:30 in winter (00:30 UTC next day) the route of the 8th still starts', async () => {
      agora = new Date('2026-12-09T00:30:00Z');
      cliente.guardar(aprovada({ data: '2026-12-08' }));

      const rota = await ciclo.iniciar(18, { operadorId: 12 });

      expect(rota.estado).toBe(RotaEstado.EM_CURSO);
    });

    it('answers 422 when the operator already has a route EM_CURSO', async () => {
      cliente.guardar(aprovada());
      cliente.guardar(
        aprovada({ id: 17, data: '2026-12-07', estado: RotaEstado.EM_CURSO }),
      );

      expect(await estado(ciclo.iniciar(18, { operadorId: 12 }))).toBe(422);
      expect(cliente.atualizacoes).toEqual([]);
    });

    it.each([409, 422])(
      'passes on System refusing the start with %i, without announcing',
      async (codigo) => {
        // 409: started meanwhile; 422: another start won the operator's lock.
        cliente.guardar(aprovada());
        cliente.erroAoEscrever = new HttpException('System', codigo);

        expect(await estado(ciclo.iniciar(18, { operadorId: 12 }))).toBe(
          codigo,
        );
        expect(publicador.eventos).toEqual([]);
      },
    );
  });

  describe('registarRecolha', () => {
    const emCurso = (alteracoes: Partial<RotaDto> = {}) =>
      rotaBase({
        estado: RotaEstado.EM_CURSO,
        operador_id: 12,
        supervisor_id: 3,
        hora_inicio: '2026-12-08T08:00:00.000Z',
        ...alteracoes,
      });

    // Only System knows the sensor: Process never asks for the container.
    beforeEach(() => {
      cliente.sensores = { Dumpster_01: 'SNS-SIM-001' };
    });

    it('registers the pickup and announces recolha.registada with the operator and sensor', async () => {
      cliente.guardar(emCurso());

      const recolha = await ciclo.registarRecolha(18, 51, {
        operadorId: 12,
        dataHora: '2026-12-08T08:40:00.000Z',
        observacoes: 'Tampa partida',
      });

      expect(recolha).toEqual({
        id: 88,
        paragem_id: 51,
        operador_id: 12,
        data_hora: '2026-12-08T08:40:00.000Z',
        observacoes: 'Tampa partida',
        rota_concluida: false,
      });
      expect(publicador.eventos).toEqual([
        {
          topico: 'recolha.registada',
          payload: {
            recolha_id: 88,
            rota_id: 18,
            paragem_id: 51,
            operador_id: 12,
            contentor_id: 'Dumpster_01',
            sensor_id: 'SNS-SIM-001',
            data_hora: '2026-12-08T08:40:00.000Z',
          },
        },
      ]);
    });

    it('on the last stop, announces the finished route after the pickup', async () => {
      cliente.guardar(
        emCurso({
          paragens: [
            { id: 51, ordem: 1, contentor_id: 'Dumpster_01', recolhida: false },
            { id: 52, ordem: 2, contentor_id: 'Dumpster_02', recolhida: true },
          ],
        }),
      );

      const recolha = await ciclo.registarRecolha(18, 51, {
        operadorId: 12,
        dataHora: '2026-12-08T08:40:00.000Z',
      });

      expect(recolha.rota_concluida).toBe(true);
      expect(publicador.eventos.map((e) => e.topico)).toEqual([
        'recolha.registada',
        'rota.atualizada',
      ]);
      expect(publicador.eventos[1].payload).toMatchObject({
        id: 18,
        estado: RotaEstado.CONCLUIDA,
        hora_fim: '2026-12-08T08:40:00.000Z',
      });
    });

    const recusa = async (
      rota: RotaDto | null,
      pedido: { paragemId?: number; operadorId?: number; dataHora?: string },
    ) => {
      if (rota) cliente.guardar(rota);
      const codigo = await estado(
        ciclo.registarRecolha(18, pedido.paragemId ?? 51, {
          operadorId: pedido.operadorId ?? 12,
          dataHora: pedido.dataHora ?? '2026-12-08T08:40:00.000Z',
        }),
      );
      expect(cliente.recolhas).toEqual([]);
      expect(publicador.eventos).toEqual([]);
      return codigo;
    };

    it('answers 404 for a route that does not exist', async () => {
      expect(await recusa(null, {})).toBe(404);
    });

    it('answers 422 when the operator is not the one assigned', async () => {
      expect(await recusa(emCurso(), { operadorId: 13 })).toBe(422);
    });

    it.each([RotaEstado.APROVADA, RotaEstado.CONCLUIDA])(
      'answers 422 for a route that is %s',
      async (atual) => {
        expect(await recusa(emCurso({ estado: atual }), {})).toBe(422);
      },
    );

    it('answers 404 for a stop that is not on the route', async () => {
      expect(await recusa(emCurso(), { paragemId: 99 })).toBe(404);
    });

    it('answers 409 for a stop already collected', async () => {
      const rota = emCurso();
      rota.paragens[0].recolhida = true;
      expect(await recusa(rota, {})).toBe(409);
    });

    it.each(['ontem', '2026-12-08', '2026-13-01T10:00:00Z'])(
      'answers 400 for data_hora %p, which is not a date-time',
      async (dataHora) => {
        expect(await recusa(emCurso(), { dataHora })).toBe(400);
      },
    );

    it('without data_hora, records the pickup at the server clock', async () => {
      cliente.guardar(emCurso());

      const recolha = await ciclo.registarRecolha(18, 51, {
        operadorId: 12,
        dataHora: undefined,
      });

      expect(recolha.data_hora).toBe(AGORA.toISOString());
    });

    it('answers 400 for a data_hora in the future', async () => {
      expect(
        await recusa(emCurso(), { dataHora: '2026-12-08T09:00:01.000Z' }),
      ).toBe(400);
    });

    it('answers 422 for a data_hora before the route started', async () => {
      expect(
        await recusa(emCurso(), { dataHora: '2026-12-08T07:59:59.000Z' }),
      ).toBe(422);
    });

    it('passes on 409 when System finds the stop collected meanwhile', async () => {
      cliente.guardar(emCurso());
      cliente.erroAoEscrever = new HttpException('System', 409);

      expect(
        await estado(
          ciclo.registarRecolha(18, 51, {
            operadorId: 12,
            dataHora: '2026-12-08T08:40:00.000Z',
          }),
        ),
      ).toBe(409);
      expect(publicador.eventos).toEqual([]);
    });

    it('still returns the pickup when the announcements fail', async () => {
      cliente.guardar(
        emCurso({
          paragens: [
            { id: 51, ordem: 1, contentor_id: 'Dumpster_01', recolhida: false },
          ],
        }),
      );
      publicador.erro = new Error('broker down');

      const recolha = await ciclo.registarRecolha(18, 51, {
        operadorId: 12,
        dataHora: '2026-12-08T08:40:00.000Z',
      });

      expect(recolha).toMatchObject({ id: 88, rota_concluida: true });
    });
  });

  describe('trajeto (KAN-110)', () => {
    const TRAJETO: [number, number][] = [
      [37.7445, -25.652],
      [37.74, -25.66],
      [37.7445, -25.652],
    ];

    beforeEach(() => {
      cliente.contentores.set('Dumpster_01', {
        id: 'Dumpster_01',
        localizacao: [37.739612, -25.668739],
      });
      cliente.contentores.set('Dumpster_02', {
        id: 'Dumpster_02',
        localizacao: [37.74389, -25.57314],
      });
    });

    it('asks ORS for the loop from the route depot through the stops by ordem and returns the street path', async () => {
      cliente.guardar(
        rotaBase({
          estado: RotaEstado.EM_CURSO,
          paragens: [
            { id: 52, ordem: 2, contentor_id: 'Dumpster_01', recolhida: false },
            { id: 51, ordem: 1, contentor_id: 'Dumpster_02', recolhida: true },
          ],
        }),
      );
      cliente.respostaDirecoes = {
        distancia_total_km: 18.43,
        duracao_total_min: 25,
        coordenadas: TRAJETO,
      };

      await expect(ciclo.trajeto(18)).resolves.toEqual({
        coordenadas: TRAJETO,
      });
      expect(cliente.pedidosDirecoes).toEqual([
        {
          ponto_partida: [37.7445, -25.652],
          paragens: [
            [37.74389, -25.57314],
            [37.739612, -25.668739],
          ],
        },
      ]);
    });

    it('answers 404 for a route that does not exist', async () => {
      expect(await estado(ciclo.trajeto(99))).toBe(404);
    });

    it('answers 503 when ORS is unavailable, so the map falls back to straight lines', async () => {
      cliente.guardar(rotaBase());
      cliente.respostaDirecoes = null;

      expect(await estado(ciclo.trajeto(18))).toBe(503);
    });
  });
});
