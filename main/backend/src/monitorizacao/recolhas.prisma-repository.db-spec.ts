import {
  continuaPendente,
  criarPrismaTeste,
  segurarEmTransacao,
  truncar,
} from '../prisma/db-test';
import { decidirRecolha } from './alertas';
import { RecolhasPrismaRepository } from './recolhas.prisma-repository';

const prisma = criarPrismaTeste();
const repositorio = new RecolhasPrismaRepository(prisma);
const RECOLHA = new Date('2026-12-08T11:00:00Z');

// The same `decidir` the collection processing passes in.
function registar(contentorId: string) {
  return repositorio.registarRecolha(contentorId, (estado) =>
    decidirRecolha(RECOLHA, estado),
  );
}

beforeEach(async () => {
  await truncar(prisma);
  await prisma.copiaContentor.create({
    data: {
      contentorId: 'CTN-1',
      zona: 'Centro',
      latitude: 37.74,
      longitude: -25.67,
      limiarAviso: 70,
      limiarCritico: 90,
    },
  });
});

afterAll(() => prisma.$disconnect());

describe('RecolhasPrismaRepository (Postgres)', () => {
  it('waits for a concurrent reading of the same container and closes the alert it committed', async () => {
    // A reading in flight: holds the copy row and has created an alert, not yet committed.
    const libertar = await segurarEmTransacao(`
      WITH linha AS (
        UPDATE monitorizacao.copia_contentores SET nivel_atual = 95 WHERE contentor_id = 'CTN-1'
      )
      INSERT INTO monitorizacao.alertas (contentor_id, tipo, descricao)
      VALUES ('CTN-1', 'CONTENTOR_CHEIO', 'leitura')`);

    const recolha = registar('CTN-1');
    expect(await continuaPendente(recolha)).toBe(true);
    await libertar();

    const resultado = await recolha;
    expect(resultado).toMatchObject({
      desconhecido: false,
      alertasFechados: [{ tipo: 'CONTENTOR_CHEIO', estado: 'RESOLVIDO' }],
    });
  });

  it('closes the fill-level alerts, keeps a silent-sensor alert open and records the collection', async () => {
    await prisma.alerta.createMany({
      data: [
        { contentorId: 'CTN-1', tipo: 'CONTENTOR_QUASE_CHEIO', descricao: 'a' },
        {
          contentorId: 'CTN-1',
          tipo: 'CONTENTOR_CHEIO',
          estado: 'RECONHECIDO',
          descricao: 'b',
        },
        {
          contentorId: 'CTN-1',
          tipo: 'SENSOR_SEM_COMUNICACAO',
          descricao: 'c',
        },
      ],
    });

    await registar('CTN-1');

    const alertas = await prisma.alerta.findMany({ orderBy: { id: 'asc' } });
    expect(alertas.map((a) => [a.tipo, a.estado])).toEqual([
      ['CONTENTOR_QUASE_CHEIO', 'RESOLVIDO'],
      ['CONTENTOR_CHEIO', 'RESOLVIDO'],
      ['SENSOR_SEM_COMUNICACAO', 'ATIVO'],
    ]);
    const copia = await prisma.copiaContentor.findUniqueOrThrow({
      where: { contentorId: 'CTN-1' },
    });
    expect(copia.ultimaRecolha).toEqual(RECOLHA);
  });

  it('reports an unknown container', async () => {
    expect(await registar('CTN-X')).toEqual({ desconhecido: true });
  });
});
