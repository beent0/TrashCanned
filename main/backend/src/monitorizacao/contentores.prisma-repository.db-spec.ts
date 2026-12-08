import { continuaPendente, criarPrismaTeste, truncar } from '../prisma/db-test';
import { ContentoresPrismaRepository } from './contentores.prisma-repository';

const prisma = criarPrismaTeste();
const repositorio = new ContentoresPrismaRepository(prisma);

function copia(contentorId: string, sensorId: string | null) {
  return {
    contentorId,
    sensorId,
    zona: 'Centro',
    latitude: 37.74,
    longitude: -25.67,
    limiarAviso: 70,
    limiarCritico: 90,
  };
}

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
    data: [copia('CTN-1', 'SNS-1'), copia('CTN-2', null), copia('CTN-3', null)],
  });
});

afterAll(() => prisma.$disconnect());

describe('ContentoresPrismaRepository (Postgres)', () => {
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
});
