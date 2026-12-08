import { Logger } from '@nestjs/common';
import { criarPrismaTeste, segurarEmTransacao } from '../prisma/db-test';
import { GeracaoRotas } from './geracao-rotas';
import { TemporizadorRotas } from './temporizador-rotas';

const prisma = criarPrismaTeste();

// The real timer with a generator that only counts calls.
function criarTemporizador() {
  const gerar = jest.fn(() => Promise.resolve());
  const temporizador = new TemporizadorRotas(prisma, {
    gerar,
  } as unknown as GeracaoRotas);
  return { temporizador, gerar };
}

beforeAll(() => jest.spyOn(Logger.prototype, 'log').mockImplementation());
afterAll(() => prisma.$disconnect());

describe('TemporizadorRotas (Postgres)', () => {
  it('generates the route when the lock is free', async () => {
    const { temporizador, gerar } = criarTemporizador();

    await temporizador.gerarRotaDiaria();

    expect(gerar).toHaveBeenCalledTimes(1);
    expect(gerar).toHaveBeenCalledWith({ origem: 'temporizador' });
  });

  it('skips generation while another replica holds the lock', async () => {
    const { temporizador, gerar } = criarTemporizador();
    const libertar = await segurarEmTransacao(
      'SELECT pg_advisory_xact_lock(28, 1)',
    );

    await temporizador.gerarRotaDiaria();
    await libertar();

    expect(gerar).not.toHaveBeenCalled();
  });

  it('lets only one of two concurrent runs generate the route', async () => {
    const { temporizador, gerar } = criarTemporizador();
    // The first run's generation stays open, so its transaction keeps the lock.
    let soltar!: () => void;
    gerar.mockImplementationOnce(() => new Promise((r) => (soltar = r)));
    const primeira = temporizador.gerarRotaDiaria();
    while (gerar.mock.calls.length === 0) {
      await new Promise((r) => setTimeout(r, 10));
    }

    await temporizador.gerarRotaDiaria();
    soltar();
    await primeira;

    expect(gerar).toHaveBeenCalledTimes(1);
  });
});
