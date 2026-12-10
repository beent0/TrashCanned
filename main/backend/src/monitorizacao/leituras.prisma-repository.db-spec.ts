import {
  continuaPendente,
  copiaContentor,
  criarPrismaTeste,
  segurarEmTransacao,
  truncar,
} from '../prisma/db-test';
import { avaliarAlertas } from './alertas';
import { NovaLeitura } from './ingestao-leituras';
import { LeiturasPrismaRepository } from './leituras.prisma-repository';

const prisma = criarPrismaTeste();
const repositorio = new LeiturasPrismaRepository(prisma);

function leitura(nivel: number, dataHora: string): NovaLeitura {
  return {
    sensorId: 'SNS-1',
    contentorId: 'CTN-1',
    nivelMedido: nivel,
    nivelEnchimento: nivel,
    dataHora: new Date(dataHora),
  };
}

// The same `decidir` the ingestion passes in.
function guardar(l: NovaLeitura) {
  return repositorio.guardarLeitura(l, (estado) => avaliarAlertas(l, estado));
}

async function alertasPorTipo() {
  const linhas = await prisma.alerta.groupBy({
    by: ['tipo'],
    _count: true,
    orderBy: { tipo: 'asc' },
  });
  return linhas.map((l) => [l.tipo, l._count]);
}

beforeEach(async () => {
  await truncar(prisma);
  await prisma.copiaContentor.create({
    data: copiaContentor('CTN-1', 'SNS-1'),
  });
});

afterAll(() => prisma.$disconnect());

describe('LeiturasPrismaRepository (Postgres)', () => {
  it('waits for a concurrent reading of the same container and sees the alerts it committed', async () => {
    // Another reading in flight: holds the copy row and has created the critical alert, not yet committed.
    const libertar = await segurarEmTransacao(`
      WITH linha AS (
        UPDATE monitorizacao.copia_contentores SET nivel_atual = 95 WHERE contentor_id = 'CTN-1'
      )
      INSERT INTO monitorizacao.alertas (contentor_id, tipo, descricao)
      VALUES ('CTN-1', 'CONTENTOR_CHEIO', 'outra')`);

    const guardada = guardar(leitura(96, '2026-12-08T10:00:00Z'));
    expect(await continuaPendente(guardada)).toBe(true);
    await libertar();

    expect(await guardada).toMatchObject({
      duplicada: false,
      alertasCriados: [],
    });
    expect(await alertasPorTipo()).toEqual([['CONTENTOR_CHEIO', 1]]);
  });

  it('creates exactly one CHEIO alert for concurrent critical readings', async () => {
    await Promise.all(
      [1, 2, 3, 4, 5].map((s) =>
        guardar(leitura(95, `2026-12-08T10:00:0${s}Z`)),
      ),
    );

    expect(await alertasPorTipo()).toEqual([['CONTENTOR_CHEIO', 1]]);
  });

  it('resolves the open QUASE_CHEIO without a user and opens CHEIO in the same transaction', async () => {
    await guardar(leitura(85, '2026-12-08T10:00:00Z'));

    const critica = await guardar(leitura(96, '2026-12-08T10:05:00Z'));

    expect(critica).toMatchObject({
      alertasCriados: [expect.objectContaining({ tipo: 'CONTENTOR_CHEIO' })],
      alertasFechados: [
        expect.objectContaining({
          tipo: 'CONTENTOR_QUASE_CHEIO',
          estado: 'RESOLVIDO',
          resolvidoPorId: null,
        }),
      ],
    });
    const linhas = await prisma.alerta.findMany({ orderBy: { id: 'asc' } });
    expect(linhas.map((l) => [l.tipo, l.estado, l.resolvidoPorId])).toEqual([
      ['CONTENTOR_QUASE_CHEIO', 'RESOLVIDO', null],
      ['CONTENTOR_CHEIO', 'ATIVO', null],
    ]);
  });

  it('never moves the level backwards and raises no alert for an older reading', async () => {
    await guardar(leitura(10, '2026-12-08T10:00:00Z'));

    const antiga = await guardar(leitura(95, '2026-12-08T09:00:00Z'));

    expect(antiga).toEqual({
      duplicada: false,
      nivelMudou: false,
      alertasCriados: [],
      alertasFechados: [],
    });
    const copia = await prisma.copiaContentor.findUniqueOrThrow({
      where: { contentorId: 'CTN-1' },
    });
    expect(copia.nivelAtual.toNumber()).toBe(10);
    expect(copia.ultimaComunicacao).toEqual(new Date('2026-12-08T10:00:00Z'));
    expect(await prisma.alerta.count()).toBe(0);
  });

  it('reports a repeated reading as duplicate and changes nothing', async () => {
    await guardar(leitura(95, '2026-12-08T10:00:00Z'));
    const antes = await prisma.copiaContentor.findUniqueOrThrow({
      where: { contentorId: 'CTN-1' },
    });

    expect(await guardar(leitura(95, '2026-12-08T10:00:00Z'))).toEqual({
      duplicada: true,
    });
    expect(await prisma.leitura.count()).toBe(1);
    expect(await alertasPorTipo()).toEqual([['CONTENTOR_CHEIO', 1]]);
    expect(
      await prisma.copiaContentor.findUniqueOrThrow({
        where: { contentorId: 'CTN-1' },
      }),
    ).toEqual(antes);
  });
});
