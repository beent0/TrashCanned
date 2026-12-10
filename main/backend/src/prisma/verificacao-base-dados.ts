import { Injectable } from '@nestjs/common';
import { comTimeout } from '../com-timeout';
import { PrismaService } from './prisma.service';

// A hanging database answers "down" instead of hanging the caller.
const TIMEOUT_VERIFICACAO_BASE_DADOS_MS = 2_000;

// Whether this service's database answers, as its own DB user (KAN-74): readiness and monitorizacao's consumer gate
// share it. That user only logs in once the migrate Job ran (KAN-85), so a pass also means migrations ran.
@Injectable()
export class VerificacaoBaseDados {
  // The SELECT 1 still running, if any.
  private consultaPendente?: Promise<unknown>;

  constructor(private readonly prisma: PrismaService) {}

  // Resolves once SELECT 1 answers; rejects after the timeout or when a previous check has not answered yet. The
  // timeout does not cancel the query, which keeps its pool connection, so only one runs at a time. The pool's own
  // query limit (PrismaService) ends a query that never answers, so this guard always clears (KAN-109).
  async verificar(): Promise<void> {
    if (this.consultaPendente) {
      throw new Error('Verificação anterior ainda sem resposta');
    }
    // A plain promise, so the Prisma thenable is subscribed to (and the query sent) exactly once.
    const consulta = Promise.resolve(this.prisma.$queryRaw`SELECT 1`);
    this.consultaPendente = consulta;
    const limpar = () => (this.consultaPendente = undefined);
    void consulta.then(limpar, limpar);
    await comTimeout(consulta, TIMEOUT_VERIFICACAO_BASE_DADOS_MS);
  }
}
