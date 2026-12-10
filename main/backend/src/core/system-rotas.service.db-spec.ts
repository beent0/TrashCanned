import { HttpException } from '@nestjs/common';
import { Role, RotaEstado } from '@prisma/client';
import {
  continuaPendente,
  criarPrismaTeste,
  segurarEmTransacao,
} from '../prisma/db-test';
import { diaUtc } from './rotas-util';
import { SystemRotasService } from './system-rotas.service';

const prisma = criarPrismaTeste();
// Winter: 2026-12-08 09:00 UTC is 08:00 in the Azores, same day.
const AGORA = new Date('2026-12-08T09:00:00Z');
const rotas = new SystemRotasService(prisma, () => AGORA);

const SUPERVISOR = 3;
const OPERADOR = 12;
const OUTRO_OPERADOR = 13;
const OPERADOR_INATIVO = 14;
const TECNICO = 15;

async function utilizador(id: number, role: Role, ativo = true) {
  await prisma.utilizador.create({
    data: {
      id,
      nome: `U${id}`,
      email: `u${id}@trashcanned.test`,
      passwordHash: 'x',
      role,
      ativo,
      // Operators belong to a company (chk_utilizador_operador_empresa).
      empresaId: role === Role.OPERADOR ? 1 : null,
    },
  });
}

async function contentor(id: string, sensorId?: string) {
  await prisma.contentor.create({
    data: {
      id,
      zona: 'Centro',
      latitude: 37.74,
      longitude: -25.67,
      capacidadeL: 1000,
    },
  });
  if (sensorId) {
    await prisma.sensor.create({ data: { id: sensorId, contentorId: id } });
  }
}

// A route with one stop per container, in that order; returns its id.
async function rota(
  estado: RotaEstado,
  contentores: string[],
  extra: {
    data?: string;
    operadorId?: number;
    horaInicio?: Date;
    depositoId?: number;
  } = {},
): Promise<number> {
  const criada = await prisma.rota.create({
    data: {
      data: diaUtc(extra.data ?? '2026-12-08'),
      depositoId: extra.depositoId ?? 1,
      estado,
      operadorId: extra.operadorId ?? null,
      horaInicio: extra.horaInicio ?? null,
      distanciaEstimadaKm: 10,
      paragens: {
        create: contentores.map((contentorId, i) => ({
          contentorId,
          ordem: i + 1,
        })),
      },
    },
  });
  return criada.id;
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

beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    `TRUNCATE core.recolhas, core.paragens, core.rotas, core.sensores,
       core.contentores, core.depositos, core.auditoria, core.utilizadores, core.empresas
     RESTART IDENTITY CASCADE`,
  );
  await prisma.empresa.create({ data: { id: 1, nome: 'Recolhas SA' } });
  await prisma.deposito.createMany({
    data: [
      { id: 1, nome: 'Ponta Delgada', latitude: 37.7445, longitude: -25.652 },
      { id: 2, nome: 'Ribeira Grande', latitude: 37.82, longitude: -25.52 },
    ],
  });
  await utilizador(SUPERVISOR, Role.SUPERVISOR);
  await utilizador(OPERADOR, Role.OPERADOR);
  await utilizador(OUTRO_OPERADOR, Role.OPERADOR);
  await utilizador(OPERADOR_INATIVO, Role.OPERADOR, false);
  await utilizador(TECNICO, Role.TECNICO);
  await contentor('C1', 'SNS-1');
  await contentor('C2');
  await contentor('C3');
});

afterAll(() => prisma.$disconnect());

describe('SystemRotasService lifecycle writes (Postgres)', () => {
  describe('approving', () => {
    it('approves a GERADA route for an active operator and records the supervisor', async () => {
      const id = await rota(RotaEstado.GERADA, ['C1', 'C2']);

      const aprovada = await rotas.atualizar(id, {
        estado: RotaEstado.APROVADA,
        operador_id: OPERADOR,
        supervisor_id: SUPERVISOR,
      });

      expect(aprovada).toMatchObject({
        id,
        estado: RotaEstado.APROVADA,
        operador_id: OPERADOR,
        supervisor_id: SUPERVISOR,
      });
    });

    it.each([
      ['an unknown user', 999],
      ['a deactivated operator', OPERADOR_INATIVO],
      ['a user who is not an operator', TECNICO],
    ])('answers 422 for %s and leaves the route GERADA', async (_caso, op) => {
      const id = await rota(RotaEstado.GERADA, ['C1']);

      expect(
        await estado(
          rotas.atualizar(id, {
            estado: RotaEstado.APROVADA,
            operador_id: op,
            supervisor_id: SUPERVISOR,
          }),
        ),
      ).toBe(422);
      expect((await rotas.obter(id)).estado).toBe(RotaEstado.GERADA);
    });

    it('answers 409 to the second of two concurrent approvals and keeps the first operator', async () => {
      const id = await rota(RotaEstado.GERADA, ['C1']);
      // Another supervisor's approval in flight: holds the route row.
      const libertar = await segurarEmTransacao(
        `UPDATE core.rotas SET estado = 'APROVADA', operador_id = ${OUTRO_OPERADOR} WHERE id = ${id}`,
      );

      const segunda = estado(
        rotas.atualizar(id, {
          estado: RotaEstado.APROVADA,
          operador_id: OPERADOR,
          supervisor_id: SUPERVISOR,
        }),
      );
      expect(await continuaPendente(segunda)).toBe(true);
      await libertar();

      expect(await segunda).toBe(409);
      expect((await rotas.obter(id)).operador_id).toBe(OUTRO_OPERADOR);
    });

    // KAN-95: generation lets two GERADA routes share a bin; approval is the gate.
    it('answers 409 naming the bins already on another approved route, and leaves the route GERADA', async () => {
      const hoje = await rota(RotaEstado.GERADA, ['C1', 'C2']);
      const amanha = await rota(RotaEstado.GERADA, ['C3', 'C1'], {
        data: '2026-12-09',
      });
      await rotas.atualizar(hoje, {
        estado: RotaEstado.APROVADA,
        operador_id: OPERADOR,
        supervisor_id: SUPERVISOR,
      });

      const recusa = rotas.atualizar(amanha, {
        estado: RotaEstado.APROVADA,
        operador_id: OUTRO_OPERADOR,
        supervisor_id: SUPERVISOR,
      });

      await expect(recusa).rejects.toThrow(
        'Contentores já numa rota ativa: C1.',
      );
      expect(await estado(recusa)).toBe(409);
      expect(await rotas.obter(amanha)).toMatchObject({
        estado: RotaEstado.GERADA,
        operador_id: null,
      });
    });

    it('answers 409 for a route already APROVADA, about its state, not its own bins', async () => {
      const id = await rota(RotaEstado.APROVADA, ['C1'], {
        operadorId: OPERADOR,
      });

      await expect(
        rotas.atualizar(id, {
          estado: RotaEstado.APROVADA,
          operador_id: OUTRO_OPERADOR,
          supervisor_id: SUPERVISOR,
        }),
      ).rejects.toThrow(
        `A rota ${id} foi alterada entretanto (está APROVADA).`,
      );
    });

    it('waits for an approval in flight, then answers 409 for a bin it took', async () => {
      const primeira = await rota(RotaEstado.GERADA, ['C1']);
      const segunda = await rota(RotaEstado.GERADA, ['C1'], {
        data: '2026-12-09',
      });
      // Another supervisor's approval in flight: holds the approval lock and has
      // approved the first route, not yet committed.
      const libertar = await segurarEmTransacao(
        `SELECT pg_advisory_xact_lock(95, 1);
         UPDATE core.rotas SET estado = 'APROVADA', operador_id = ${OPERADOR} WHERE id = ${primeira}`,
      );

      const resposta = estado(
        rotas.atualizar(segunda, {
          estado: RotaEstado.APROVADA,
          operador_id: OUTRO_OPERADOR,
          supervisor_id: SUPERVISOR,
        }),
      );
      expect(await continuaPendente(resposta)).toBe(true);
      await libertar();

      expect(await resposta).toBe(409);
    });

    it('waits for a stop change in flight, then checks the new stops', async () => {
      await rota(RotaEstado.APROVADA, ['C1'], { operadorId: OPERADOR });
      const id = await rota(RotaEstado.GERADA, ['C2'], { data: '2026-12-09' });
      // An adjustment in flight: holds the route row and swaps C2 for C1.
      const libertar = await segurarEmTransacao(
        `SELECT id FROM core.rotas WHERE id = ${id} FOR UPDATE;
         DELETE FROM core.paragens WHERE rota_id = ${id};
         INSERT INTO core.paragens (rota_id, contentor_id, ordem) VALUES (${id}, 'C1', 1)`,
      );

      const resposta = estado(
        rotas.atualizar(id, {
          estado: RotaEstado.APROVADA,
          operador_id: OUTRO_OPERADOR,
          supervisor_id: SUPERVISOR,
        }),
      );
      expect(await continuaPendente(resposta)).toBe(true);
      await libertar();

      expect(await resposta).toBe(409);
    });

    it('approves a route whose bin is only on an APROVADA route from a past day', async () => {
      await rota(RotaEstado.APROVADA, ['C1'], {
        operadorId: OPERADOR,
        data: '2026-12-07',
      });
      const id = await rota(RotaEstado.GERADA, ['C1']);

      const aprovada = await rotas.atualizar(id, {
        estado: RotaEstado.APROVADA,
        operador_id: OUTRO_OPERADOR,
        supervisor_id: SUPERVISOR,
      });

      expect(aprovada.estado).toBe(RotaEstado.APROVADA);
    });

    it('answers 404 for a route that does not exist', async () => {
      expect(
        await estado(
          rotas.atualizar(999, {
            estado: RotaEstado.APROVADA,
            operador_id: OPERADOR,
            supervisor_id: SUPERVISOR,
          }),
        ),
      ).toBe(404);
    });
  });

  describe('starting', () => {
    const iniciar = (id: number) =>
      rotas.atualizar(id, {
        estado: RotaEstado.EM_CURSO,
        hora_inicio: '2026-12-08T08:30:00.000Z',
      });

    it('starts an APROVADA route and stamps hora_inicio', async () => {
      const id = await rota(RotaEstado.APROVADA, ['C1'], {
        operadorId: OPERADOR,
      });

      expect(await iniciar(id)).toMatchObject({
        estado: RotaEstado.EM_CURSO,
        hora_inicio: '2026-12-08T08:30:00.000Z',
      });
    });

    it('answers 409 for a route that is no longer APROVADA', async () => {
      const id = await rota(RotaEstado.EM_CURSO, ['C1'], {
        operadorId: OPERADOR,
      });

      expect(await estado(iniciar(id))).toBe(409);
    });

    it('answers 422 when the operator already has a route EM_CURSO', async () => {
      await rota(RotaEstado.EM_CURSO, ['C2'], {
        operadorId: OPERADOR,
        data: '2026-12-07',
      });
      const id = await rota(RotaEstado.APROVADA, ['C1'], {
        operadorId: OPERADOR,
      });

      expect(await estado(iniciar(id))).toBe(422);
      expect((await rotas.obter(id)).estado).toBe(RotaEstado.APROVADA);
    });

    it('lets only one of two concurrent starts by the same operator through', async () => {
      const primeira = await rota(RotaEstado.APROVADA, ['C1'], {
        operadorId: OPERADOR,
      });
      const segunda = await rota(RotaEstado.APROVADA, ['C2'], {
        operadorId: OPERADOR,
        depositoId: 2,
      });
      // The first start in flight: holds the operator and has started its route.
      const libertar = await segurarEmTransacao(`
        WITH operador AS (
          SELECT id FROM core.utilizadores WHERE id = ${OPERADOR} FOR UPDATE
        )
        UPDATE core.rotas SET estado = 'EM_CURSO', hora_inicio = now()
        WHERE id = ${primeira} AND EXISTS (SELECT 1 FROM operador)`);

      const resultado = estado(iniciar(segunda));
      expect(await continuaPendente(resultado)).toBe(true);
      await libertar();

      expect(await resultado).toBe(422);
      expect((await rotas.obter(segunda)).estado).toBe(RotaEstado.APROVADA);
    });
  });

  describe('replacing the stops', () => {
    const substituir = (id: number, contentores: string[]) =>
      rotas.substituirParagens(id, {
        paragens: contentores.map((contentor_id, i) => ({
          contentor_id,
          ordem: i + 1,
        })),
        distancia_estimada_km: 4.21,
        otimizada: false,
        duracao_estimada_min: null,
      });

    it('replaces the stops of a GERADA route and its estimate', async () => {
      const id = await rota(RotaEstado.GERADA, ['C1', 'C2']);

      const ajustada = await substituir(id, ['C3', 'C1']);

      expect(ajustada).toMatchObject({
        estado: RotaEstado.GERADA,
        otimizada: false,
        distancia_estimada_km: 4.21,
        duracao_estimada_min: null,
      });
      expect(ajustada.paragens.map((p) => [p.ordem, p.contentor_id])).toEqual([
        [1, 'C3'],
        [2, 'C1'],
      ]);
    });

    it('answers 409 for a route that is no longer GERADA and keeps its stops', async () => {
      const id = await rota(RotaEstado.APROVADA, ['C1'], {
        operadorId: OPERADOR,
      });

      expect(await estado(substituir(id, ['C2']))).toBe(409);
      expect(
        (await rotas.obter(id)).paragens.map((p) => p.contentor_id),
      ).toEqual(['C1']);
    });

    it('answers 422 for a container that does not exist', async () => {
      const id = await rota(RotaEstado.GERADA, ['C1']);

      expect(await estado(substituir(id, ['C1', 'NAO-EXISTE']))).toBe(422);
    });

    it('answers 404 for a route that does not exist', async () => {
      expect(await estado(substituir(999, ['C1']))).toBe(404);
    });
  });

  describe('pending containers', () => {
    it('frees the containers of an APROVADA route from a past day, but not of one EM_CURSO', async () => {
      await rota(RotaEstado.APROVADA, ['C1'], {
        operadorId: OPERADOR,
        data: '2026-12-07',
      });
      await rota(RotaEstado.EM_CURSO, ['C2'], {
        operadorId: OUTRO_OPERADOR,
        data: '2026-12-07',
        depositoId: 2,
      });
      await rota(RotaEstado.APROVADA, ['C3'], { operadorId: OPERADOR });

      expect((await rotas.contentoresPendentes()).sort()).toEqual(['C2', 'C3']);
    });

    it('uses the Azores day: at 23:30 in winter yesterday is still today', async () => {
      const tarde = new SystemRotasService(
        prisma,
        () => new Date('2026-12-09T00:30:00Z'),
      );
      await rota(RotaEstado.APROVADA, ['C1'], { operadorId: OPERADOR });

      expect(await tarde.contentoresPendentes()).toEqual(['C1']);
    });
  });

  describe('saving the day route in test mode (ROTAS_TESTE=true)', () => {
    afterEach(() => {
      delete process.env.ROTAS_TESTE;
    });
    const gravarDia = () =>
      rotas.gravar({
        data: '2026-12-08',
        deposito_id: 1,
        otimizada: false,
        distancia_estimada_km: 5,
        substituir: true,
        paragens: [
          { contentor_id: 'C2', ordem: 1 },
          { contentor_id: 'C1', ordem: 2 },
        ],
      });
    // An EM_CURSO day route with C1 collected and C2 still pending.
    const emCursoComRecolha = async () => {
      const id = await rota(RotaEstado.EM_CURSO, ['C1', 'C2'], {
        operadorId: OPERADOR,
        horaInicio: new Date('2026-12-08T08:00:00Z'),
      });
      const paragem = await prisma.paragem.findFirstOrThrow({
        where: { rotaId: id, contentorId: 'C1' },
      });
      await rotas.inserirRecolha(id, paragem.id, {
        data_hora: '2026-12-08T08:40:00.000Z',
        observacoes: null,
        operador_id: OPERADOR,
      });
      return id;
    };

    it('replaces an EM_CURSO route with pickups, its bins eligible again', async () => {
      process.env.ROTAS_TESTE = 'true';
      const antiga = await emCursoComRecolha();

      const nova = await gravarDia();

      expect(nova).toMatchObject({
        estado: RotaEstado.GERADA,
        paragens: [
          { contentor_id: 'C2', ordem: 1 },
          { contentor_id: 'C1', ordem: 2 },
        ],
      });
      expect(nova.id).not.toBe(antiga);
      expect(await prisma.rota.count()).toBe(1);
      expect(await prisma.recolha.count()).toBe(0);
    });

    it('replaces a CONCLUIDA route again and again', async () => {
      process.env.ROTAS_TESTE = 'true';
      await rota(RotaEstado.CONCLUIDA, ['C1']);

      await gravarDia();
      const ultima = await gravarDia();

      expect(await prisma.rota.findMany({ select: { id: true } })).toEqual([
        { id: ultima.id },
      ]);
    });

    it('without test mode answers 409 and keeps the route and its pickups', async () => {
      await emCursoComRecolha();

      expect(await estado(gravarDia())).toBe(409);
      expect(await prisma.recolha.count()).toBe(1);
    });
  });

  describe('registering a pickup', () => {
    const INICIO = new Date('2026-12-08T08:00:00Z');
    const emCurso = (contentores = ['C1', 'C2']) =>
      rota(RotaEstado.EM_CURSO, contentores, {
        operadorId: OPERADOR,
        horaInicio: INICIO,
      });
    const paragemDe = async (rotaId: number, contentorId: string) =>
      (
        await prisma.paragem.findFirstOrThrow({
          where: { rotaId, contentorId },
        })
      ).id;
    const recolher = (rotaId: number, paragemId: number, dataHora: string) =>
      rotas.inserirRecolha(rotaId, paragemId, {
        data_hora: dataHora,
        observacoes: null,
        operador_id: OPERADOR,
      });

    it("records the pickup and the container's ultima_recolha, leaving the route EM_CURSO", async () => {
      const id = await emCurso();
      const paragem = await paragemDe(id, 'C1');

      const recolha = await recolher(id, paragem, '2026-12-08T08:40:00.000Z');

      expect(recolha).toMatchObject({
        paragem_id: paragem,
        operador_id: OPERADOR,
        data_hora: '2026-12-08T08:40:00.000Z',
        observacoes: null,
        rota_concluida: false,
        sensor_id: 'SNS-1',
      });
      const contentor = await prisma.contentor.findUniqueOrThrow({
        where: { id: 'C1' },
      });
      expect(contentor.ultimaRecolha).toEqual(
        new Date('2026-12-08T08:40:00.000Z'),
      );
      expect((await rotas.obter(id)).estado).toBe(RotaEstado.EM_CURSO);
    });

    it('finishes the route on the last stop, with hora_fim at that pickup', async () => {
      const id = await emCurso();
      await recolher(id, await paragemDe(id, 'C2'), '2026-12-08T08:20:00.000Z');

      const recolha = await recolher(
        id,
        await paragemDe(id, 'C1'),
        '2026-12-08T08:40:00.000Z',
      );

      expect(recolha).toMatchObject({
        rota_concluida: true,
        sensor_id: 'SNS-1',
      });
      expect(await rotas.obter(id)).toMatchObject({
        estado: RotaEstado.CONCLUIDA,
        hora_fim: '2026-12-08T08:40:00.000Z',
      });
    });

    it('finishes the route when the last two stops are collected at the same time', async () => {
      const id = await emCurso();
      const c1 = await paragemDe(id, 'C1');
      const c2 = await paragemDe(id, 'C2');
      // The other pickup in flight: holds the route row and has inserted its pickup.
      const libertar = await segurarEmTransacao(`
        WITH rota AS (SELECT id FROM core.rotas WHERE id = ${id} FOR UPDATE)
        INSERT INTO core.recolhas (paragem_id, operador_id, data_hora)
        SELECT ${c2}, ${OPERADOR}, '2026-12-08T08:20:00Z' FROM rota`);

      const recolha = recolher(id, c1, '2026-12-08T08:40:00.000Z');
      expect(await continuaPendente(recolha)).toBe(true);
      await libertar();

      expect((await recolha).rota_concluida).toBe(true);
      expect((await rotas.obter(id)).estado).toBe(RotaEstado.CONCLUIDA);
    });

    it('answers 409 for a stop already collected', async () => {
      const id = await emCurso();
      const paragem = await paragemDe(id, 'C1');
      await recolher(id, paragem, '2026-12-08T08:40:00.000Z');

      expect(
        await estado(recolher(id, paragem, '2026-12-08T08:41:00.000Z')),
      ).toBe(409);
    });

    it('answers 409 for a route that is not EM_CURSO', async () => {
      const id = await rota(RotaEstado.APROVADA, ['C1'], {
        operadorId: OPERADOR,
      });

      expect(
        await estado(
          recolher(id, await paragemDe(id, 'C1'), '2026-12-08T08:40:00.000Z'),
        ),
      ).toBe(409);
    });

    it('answers 404 for a stop of another route, and for a missing route', async () => {
      const id = await emCurso(['C1']);
      const outra = await rota(RotaEstado.GERADA, ['C2'], { depositoId: 2 });
      const alheia = await paragemDe(outra, 'C2');

      expect(
        await estado(recolher(id, alheia, '2026-12-08T08:40:00.000Z')),
      ).toBe(404);
      expect(
        await estado(recolher(999, alheia, '2026-12-08T08:40:00.000Z')),
      ).toBe(404);
    });
  });
});
