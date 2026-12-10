import { criarPrismaTeste, copiaContentor, truncar } from '../prisma/db-test';
import { IngestaoLeituras } from './ingestao-leituras';
import { LeiturasPrismaRepository } from './leituras.prisma-repository';
import { Publicador } from './publicador';
import { TOPICO_ALERTA_ATUALIZADO, TOPICO_ALERTA_CRIADO } from './topicos';

const prisma = criarPrismaTeste();
// A second client, so the read at publish time cannot share the ingestion's transaction.
const leitor = criarPrismaTeste();

// Records each alert event with the state its row had in the database when it was published.
class PublicadorGravador extends Publicador {
  eventos: { topico: string; tipo: unknown; estadoNaBd: string | undefined }[] =
    [];

  async publicar(topico: string, objeto: unknown): Promise<void> {
    const { id, tipo } = objeto as { id?: number; tipo?: unknown };
    if (
      topico === TOPICO_ALERTA_ATUALIZADO ||
      topico === TOPICO_ALERTA_CRIADO
    ) {
      const linha = await leitor.alerta.findUnique({ where: { id } });
      this.eventos.push({ topico, tipo, estadoNaBd: linha?.estado });
    }
  }
}

beforeEach(async () => {
  await truncar(prisma);
  await prisma.copiaContentor.create({
    data: copiaContentor('CTN-1', 'SNS-1'),
  });
});

afterAll(async () => {
  await prisma.$disconnect();
  await leitor.$disconnect();
});

describe('IngestaoLeituras with Postgres', () => {
  it('publishes alerta.atualizado for the resolved QUASE_CHEIO only after it is committed', async () => {
    const publicador = new PublicadorGravador();
    const ingestao = new IngestaoLeituras(
      new LeiturasPrismaRepository(prisma),
      publicador,
    );
    const ler = (nivel: number, dataHora: string) =>
      ingestao.processarLeitura(
        'sensores/SNS-1/leitura',
        JSON.stringify({
          sensor_id: 'SNS-1',
          nivel_enchimento: nivel,
          data_hora: dataHora,
        }),
      );
    await ler(85, '2026-12-08T10:00:00Z');
    publicador.eventos.length = 0;

    await ler(96, '2026-12-08T10:05:00Z');

    expect(publicador.eventos).toEqual([
      {
        topico: TOPICO_ALERTA_ATUALIZADO,
        tipo: 'CONTENTOR_QUASE_CHEIO',
        estadoNaBd: 'RESOLVIDO',
      },
      {
        topico: TOPICO_ALERTA_CRIADO,
        tipo: 'CONTENTOR_CHEIO',
        estadoNaBd: 'ATIVO',
      },
    ]);
    const quaseCheio = await prisma.alerta.findFirstOrThrow({
      where: { tipo: 'CONTENTOR_QUASE_CHEIO' },
    });
    expect(quaseCheio.resolvidoPorId).toBeNull();
  });
});
