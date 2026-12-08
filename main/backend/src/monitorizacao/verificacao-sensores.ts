import { Inject, Injectable, Logger } from '@nestjs/common';
import { Alerta, alertaParaEvento } from './alertas';
import { Publicador } from './publicador';
import { TOPICO_ALERTA_CRIADO } from './topicos';

// What the repository knows about each watched container inside the check's transaction.
export interface SensorVigiado {
  contentorId: string;
  sensorId: string | null;
  sensorAssociadoEm: Date | null;
  ultimaComunicacao: Date | null;
  alertaAberto: boolean;
}

export interface NovoAlertaSensor {
  contentorId: string;
  sensorId: string;
  descricao: string;
}

export type DecidirSemComunicacao = (
  sensores: SensorVigiado[],
) => NovoAlertaSensor[];

export type ResultadoVerificar =
  { bloqueado: true } | { bloqueado: false; alertasCriados: Alerta[] };

export abstract class SensoresRepository {
  // In one transaction: takes the check's lock (bloqueado when another replica holds it), locks the watched
  // containers' copy rows and creates, dated `agora`, the SENSOR_SEM_COMUNICACAO alerts `decidir` returns.
  abstract verificar(
    agora: Date,
    decidir: DecidirSemComunicacao,
  ): Promise<ResultadoVerificar>;
}

export const JANELA_SEM_COMUNICACAO = Symbol('JANELA_SEM_COMUNICACAO');

const formatoAcores = new Intl.DateTimeFormat('pt-PT', {
  timeZone: 'Atlantic/Azores',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

// DD-MM-AAAA HH:MM in Azores local time, whatever the server's timezone.
function horaAcores(data: Date): string {
  const p = Object.fromEntries(
    formatoAcores.formatToParts(data).map((x) => [x.type, x.value]),
  );
  return `${p.day}-${p.month}-${p.year} ${p.hour}:${p.minute} (Açores)`;
}

export function decidirSemComunicacao(
  agora: Date,
  janelaMin: number,
  sensores: SensorVigiado[],
): NovoAlertaSensor[] {
  const limite = agora.getTime() - janelaMin * 60_000;
  const novos: NovoAlertaSensor[] = [];
  for (const s of sensores) {
    // ultima_comunicacao belongs to the container row: after a sensor swap it is the previous sensor's,
    // so the window counts from whichever is later, the last reading or the current sensor's attach time.
    const desdeAssociacao =
      s.sensorAssociadoEm !== null &&
      (s.ultimaComunicacao === null ||
        s.sensorAssociadoEm > s.ultimaComunicacao);
    const referencia = desdeAssociacao
      ? s.sensorAssociadoEm
      : s.ultimaComunicacao;
    if (!s.sensorId || !referencia || s.alertaAberto) continue;
    if (referencia.getTime() >= limite) continue;
    const desde = desdeAssociacao
      ? `que foi associado em ${horaAcores(referencia)}`
      : horaAcores(referencia);
    novos.push({
      contentorId: s.contentorId,
      sensorId: s.sensorId,
      descricao: `Sensor ${s.sensorId} (${s.contentorId}) sem leituras desde ${desde} (janela de ${janelaMin} min).`,
    });
  }
  return novos;
}

@Injectable()
export class VerificacaoSensores {
  private readonly logger = new Logger(VerificacaoSensores.name);

  constructor(
    private readonly repositorio: SensoresRepository,
    private readonly publicador: Publicador,
    @Inject(JANELA_SEM_COMUNICACAO) private readonly janelaMin: number,
  ) {}

  async verificarSensores(agora: Date): Promise<void> {
    const resultado = await this.repositorio.verificar(agora, (sensores) =>
      decidirSemComunicacao(agora, this.janelaMin, sensores),
    );
    // Another replica holds the lock and runs this check: nothing to do or log here.
    if (resultado.bloqueado) return;
    if (resultado.alertasCriados.length > 0) {
      this.logger.log(
        JSON.stringify({
          evento: 'sensores_sem_comunicacao',
          alertas: resultado.alertasCriados.map((a) => a.sensorId),
          pod: process.env.HOSTNAME ?? 'local',
        }),
      );
    }
    for (const alerta of resultado.alertasCriados) {
      await this.publicador.publicar(
        TOPICO_ALERTA_CRIADO,
        alertaParaEvento(alerta),
      );
    }
  }
}
