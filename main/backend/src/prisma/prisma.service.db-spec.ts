import { Logger } from '@nestjs/common';
import { AddressInfo, createServer, Server, Socket, connect } from 'net';
import { urlBaseDadosTeste } from './db-test';
import { PrismaService } from './prisma.service';
import { VerificacaoBaseDados } from './verificacao-base-dados';

// A TCP relay in front of the test database. Frozen, it drops every byte in both directions without closing
// anything: what a network partition looks like to pg, a half-open connection that never answers.
class Relay {
  congelado = false;
  private readonly sockets = new Set<Socket>();
  private readonly servidor: Server;

  constructor(
    private readonly host: string,
    private readonly porta: number,
  ) {
    this.servidor = createServer((cliente) => {
      const base = connect(this.porta, this.host);
      for (const [de, para] of [
        [cliente, base],
        [base, cliente],
      ] as const) {
        this.sockets.add(de);
        de.on('data', (pedaco) => {
          if (!this.congelado) para.write(pedaco);
        });
        de.on('error', () => para.destroy());
        de.on('close', () => {
          this.sockets.delete(de);
          para.destroy();
        });
      }
    });
  }

  async abrir(): Promise<number> {
    await new Promise<void>((resolver) =>
      this.servidor.listen(0, '127.0.0.1', resolver),
    );
    return (this.servidor.address() as AddressInfo).port;
  }

  async fechar(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise((resolver) => this.servidor.close(resolver));
  }
}

const urlTeste = new URL(urlBaseDadosTeste());

let relay: Relay;
let prisma: PrismaService;
let verificacao: VerificacaoBaseDados;
let prismaFechado: boolean;

// The real PrismaService, reaching the test database only through the relay.
beforeEach(async () => {
  relay = new Relay(urlTeste.hostname, Number(urlTeste.port || 5432));
  const url = new URL(urlTeste);
  url.hostname = '127.0.0.1';
  url.port = String(await relay.abrir());
  const databaseUrlAntes = process.env.DATABASE_URL;
  process.env.DATABASE_URL = url.toString();
  try {
    prisma = new PrismaService();
  } finally {
    process.env.DATABASE_URL = databaseUrlAntes;
  }
  prismaFechado = false;
  verificacao = new VerificacaoBaseDados(prisma);
  // An idle pool connection, so the frozen check runs on an open socket.
  await verificacao.verificar();
});

// Here rather than in each test, so a failed expect still ends the pool and jest exits.
afterEach(async () => {
  jest.restoreAllMocks();
  relay.congelado = false;
  if (!prismaFechado) await prisma.onApplicationShutdown();
  await relay.fechar();
});

const segundosDesde = (inicio: number) => (Date.now() - inicio) / 1000;

async function verificarAtePassar(ate: number): Promise<void> {
  for (;;) {
    try {
      await verificacao.verificar();
      return;
    } catch (erro) {
      if (Date.now() > ate) throw erro;
      await new Promise((resolver) => setTimeout(resolver, 250));
    }
  }
}

describe('PrismaService (Postgres)', () => {
  it('passa a verificação através do relay', async () => {
    await expect(verificacao.verificar()).resolves.toBeUndefined();
  });

  it('com a ligação meio aberta, a verificação recupera sozinha depois do limite da consulta', async () => {
    relay.congelado = true;
    const inicio = Date.now();

    await expect(verificacao.verificar()).rejects.toThrow(
      'Sem resposta em 2000 ms',
    );
    expect(segundosDesde(inicio)).toBeLessThan(3);
    await expect(verificacao.verificar()).rejects.toThrow(
      'Verificação anterior ainda sem resposta',
    );

    // The network heals, but the frozen socket's answer was lost: only the pool's query limit frees the check.
    relay.congelado = false;
    await verificarAtePassar(inicio + 14_000);
    expect(segundosDesde(inicio)).toBeLessThan(14);
  }, 20_000);

  it('com a ligação meio aberta, o encerramento fecha o Prisma em cerca de 5 s e regista fim_prisma_forcado', async () => {
    const aviso = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    relay.congelado = true;
    void verificacao.verificar().catch(() => undefined);
    await new Promise((resolver) => setTimeout(resolver, 100));
    const inicio = Date.now();

    await prisma.onApplicationShutdown();
    prismaFechado = true;

    expect(segundosDesde(inicio)).toBeLessThan(6.5);
    expect(aviso).toHaveBeenCalledWith(
      expect.stringContaining('"evento":"fim_prisma_forcado"'),
    );
  }, 20_000);
});
