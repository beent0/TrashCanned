import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import {
  JANELA_SEM_COMUNICACAO,
  VerificacaoSensores,
} from './verificacao-sensores';

// Name of the interval in Nest's SchedulerRegistry.
const NOME_INTERVALO = 'sensores-sem-comunicacao';

// SEM_COMUNICACAO_MIN: minutes without readings before a sensor is flagged. A bad value stops the service at boot.
export function lerJanelaSemComunicacao(valor: string | undefined): number {
  if (valor === undefined || valor.trim() === '') return 15;
  const minutos = Number(valor);
  if (!Number.isFinite(minutos) || minutos <= 0) {
    throw new Error(
      `SEM_COMUNICACAO_MIN tem de ser um número positivo de minutos (recebido "${valor}")`,
    );
  }
  return minutos;
}

// The Temporizador actor (UC18): runs the check every minute, or every half window when that is shorter.
@Injectable()
export class TemporizadorSensores implements OnApplicationBootstrap {
  private readonly logger = new Logger(TemporizadorSensores.name);
  private aCorrer = false;

  constructor(
    private readonly verificacao: VerificacaoSensores,
    private readonly agendador: SchedulerRegistry,
    @Inject(JANELA_SEM_COMUNICACAO) private readonly janelaMin: number,
  ) {}

  onApplicationBootstrap(): void {
    const periodoMs = Math.min(60_000, (this.janelaMin * 60_000) / 2);
    this.agendador.addInterval(
      NOME_INTERVALO,
      setInterval(() => void this.correr(), periodoMs),
    );
  }

  private async correr(): Promise<void> {
    // A slow run must not overlap the next one on the same replica.
    if (this.aCorrer) return;
    this.aCorrer = true;
    try {
      await this.verificacao.verificarSensores(new Date());
    } catch (e) {
      this.logger.error(
        JSON.stringify({
          evento: 'erro_verificacao_sensores',
          erro: String(e),
        }),
      );
    } finally {
      this.aCorrer = false;
    }
  }
}
