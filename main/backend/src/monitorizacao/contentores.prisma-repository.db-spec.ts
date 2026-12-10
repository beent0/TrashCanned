import { AlertaEstado, AlertaTipo } from '@prisma/client';
import {
  continuaPendente,
  copiaContentor,
  criarPrismaTeste,
  segurarEmTransacao,
  truncar,
} from '../prisma/db-test';
import { ContentoresPrismaRepository } from './contentores.prisma-repository';

const prisma = criarPrismaTeste();
const repositorio = new ContentoresPrismaRepository(prisma);

// Moves the sensor to `destino` the way the sync does: release it elsewhere, then associate it.
function mover(destino: string, antesDoCommit = () => Promise.resolve()) {
  return repositorio.executar(async (tx) => {
    await tx.libertarSensor('SNS-1', destino);
    await tx.atualizar(destino, {
      sensorId: 'SNS-1',
      sensorAssociadoEm: new Date(),
    });
    await antesDoCommit();
  });
}

beforeEach(async () => {
  await truncar(prisma);
  await prisma.copiaContentor.createMany({
    data: [
      copiaContentor('CTN-1', 'SNS-1'),
      copiaContentor('CTN-2'),
      copiaContentor('CTN-3'),
    ],
  });
});

afterAll(() => prisma.$disconnect());

describe('ContentoresPrismaRepository (Postgres)', () => {
  it("waits while another transaction holds the sensor's advisory lock", async () => {
    // Only the advisory lock is held: no copy row is locked, so any wait comes from it.
    const libertar = await segurarEmTransacao(
      "SELECT pg_advisory_xact_lock(hashtext('SNS-1'))",
    );

    const movida = mover('CTN-2');
    expect(await continuaPendente(movida)).toBe(true);
    await libertar();
    await movida;

    const comSensor = await prisma.copiaContentor.findMany({
      where: { sensorId: 'SNS-1' },
      select: { contentorId: true },
    });
    expect(comSensor).toEqual([{ contentorId: 'CTN-2' }]);
  });

  it('serializes two concurrent moves of one sensor so only one container holds it', async () => {
    // The first move pauses before COMMIT, holding the sensor's advisory lock with SNS-1 on CTN-2.
    let associou!: () => void;
    const pausada = new Promise<void>((r) => (associou = r));
    let confirmarPrimeira!: () => void;
    const primeira = mover('CTN-2', () => {
      associou();
      return new Promise((r) => (confirmarPrimeira = r));
    });
    await pausada;

    const segunda = mover('CTN-3');
    expect(await continuaPendente(segunda)).toBe(true);
    confirmarPrimeira();
    await Promise.all([primeira, segunda]);

    const comSensor = await prisma.copiaContentor.findMany({
      where: { sensorId: 'SNS-1' },
      select: { contentorId: true },
    });
    expect(comSensor).toEqual([{ contentorId: 'CTN-3' }]);
  });

  it('resolves only the open alerts of the removed container, with no resolver', async () => {
    const alerta = (
      contentorId: string,
      estado: AlertaEstado,
      resolvidoPorId: number | null = null,
      tipo: AlertaTipo = AlertaTipo.CONTENTOR_CHEIO,
    ) =>
      prisma.alerta.create({
        data: {
          contentorId,
          tipo,
          estado,
          descricao: `Contentor ${contentorId} atingiu 96.0%.`,
          resolvidoPorId,
        },
      });
    const ativo = await alerta('CTN-1', AlertaEstado.ATIVO);
    const reconhecido = await alerta('CTN-1', AlertaEstado.RECONHECIDO);
    const semComunicacao = await alerta(
      'CTN-1',
      AlertaEstado.ATIVO,
      null,
      AlertaTipo.SENSOR_SEM_COMUNICACAO,
    );
    const jaResolvido = await alerta('CTN-1', AlertaEstado.RESOLVIDO, 7);
    const outro = await alerta('CTN-2', AlertaEstado.ATIVO);

    const resolvidos = await repositorio.executar((tx) =>
      tx.resolverAlertasAbertos('CTN-1'),
    );

    expect(resolvidos.map((a) => a.id).sort()).toEqual(
      [ativo.id, reconhecido.id, semComunicacao.id].sort(),
    );
    const linhas = await prisma.alerta.findMany({ orderBy: { id: 'asc' } });
    expect(
      linhas.map(({ id, estado, resolvidoPorId }) => ({
        id,
        estado,
        resolvidoPorId,
      })),
    ).toEqual([
      { id: ativo.id, estado: 'RESOLVIDO', resolvidoPorId: null },
      { id: reconhecido.id, estado: 'RESOLVIDO', resolvidoPorId: null },
      { id: semComunicacao.id, estado: 'RESOLVIDO', resolvidoPorId: null },
      { id: jaResolvido.id, estado: 'RESOLVIDO', resolvidoPorId: 7 },
      { id: outro.id, estado: 'ATIVO', resolvidoPorId: null },
    ]);
  });
});
