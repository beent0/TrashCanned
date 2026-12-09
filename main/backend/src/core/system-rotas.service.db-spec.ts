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

      expect(recolha.rota_concluida).toBe(true);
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
