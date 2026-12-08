import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { GeracaoRotas } from './geracao-rotas';

// Two-key advisory lock space: (28, 1) cannot clash with other jobs' keys.
const CHAVE_LOCK: [number, number] = [28, 1];

// The lock must outlast the run: up to four sequential calls between services,
// 15 s each at worst (the optimise call includes ORS's 10 s).
const TIMEOUT_TRANSACAO_MS = 60_000;

// UC19 Temporizador: 06:00 Azores time (KAN-28). Every core replica fires it;
// the advisory lock lets one run, and the unique (data, deposito_id) index and
// the create-only save stop a second route if runs ever overlap.
@Injectable()
export class TemporizadorRotas {
  private readonly logger = new Logger(TemporizadorRotas.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly geracao: GeracaoRotas,
  ) {}

  @Cron('0 6 * * *', { name: 'gerar-rota-diaria', timeZone: 'Atlantic/Azores' })
  async gerarRotaDiaria(): Promise<void> {
    try {
      await this.prisma.$transaction(
        async (tx) => {
          // Transaction-scoped: released at COMMIT/ROLLBACK, never left on a pooled connection.
          const [{ obtido }] = await tx.$queryRaw<{ obtido: boolean }[]>`
            SELECT pg_try_advisory_xact_lock(${CHAVE_LOCK[0]}::int, ${CHAVE_LOCK[1]}::int) AS obtido`;
          if (!obtido) {
            this.logger.log(
              JSON.stringify({
                evento: 'rota_nao_gerada',
                origem: 'temporizador',
                motivo: 'lock_ocupado',
              }),
            );
            return;
          }
          await this.geracao.gerar({ origem: 'temporizador' });
        },
        { timeout: TIMEOUT_TRANSACAO_MS },
      );
    } catch (erro) {
      this.logger.error(
        JSON.stringify({
          evento: 'erro_geracao_rota',
          origem: 'temporizador',
          erro: erro instanceof Error ? erro.message : String(erro),
        }),
      );
    }
  }
}
