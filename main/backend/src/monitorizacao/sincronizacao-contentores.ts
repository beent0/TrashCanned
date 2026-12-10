import { Injectable, Logger } from '@nestjs/common';
import { Alerta, publicarAlertas } from './alertas';
import { lerDataIso } from './data-iso';
import { lerObjetoJson } from './objeto-json';
import { Publicador } from './publicador';
import { TOPICO_ALERTA_ATUALIZADO } from './topicos';

// Fields of the copy that core owns; nivel_atual and ultima_comunicacao belong to monitoring and are not here.
export interface CopiaContentorSync {
  contentorId: string;
  zona: string;
  latitude: number;
  longitude: number;
  limiarAviso: number;
  limiarCritico: number;
  ultimaRecolha: Date | null;
  sensorId: string | null;
  sensorAssociadoEm: Date | null;
  correcaoPp: number;
  removidoEm: Date | null;
}

export interface TxContentores {
  obter(contentorId: string): Promise<CopiaContentorSync | null>;
  criar(copia: CopiaContentorSync): Promise<void>;
  atualizar(
    contentorId: string,
    dados: Partial<CopiaContentorSync>,
  ): Promise<void>;
  // Clears sensor_id and sensor_associado_em on every row holding the sensor except `excetoContentorId`.
  libertarSensor(sensorId: string, excetoContentorId: string): Promise<void>;
  // Sets the container's open alerts to RESOLVIDO with no resolver and returns them (KAN-104).
  resolverAlertasAbertos(contentorId: string): Promise<Alerta[]>;
}

export abstract class ContentoresRepository {
  // Runs `fn` in one transaction; the event is acked only after it commits.
  abstract executar<T>(fn: (tx: TxContentores) => Promise<T>): Promise<T>;
}

type Op = 'CRIADO' | 'ALTERADO' | 'REMOVIDO';

interface DadosContentor {
  zona: string;
  latitude: number;
  longitude: number;
  limiarAviso: number;
  limiarCritico: number;
  ultimaRecolha: Date | null;
}

interface EventoContentor {
  op?: Op;
  contentorId: string;
  contentor?: DadosContentor;
  // undefined = absent from the event, null = explicitly no sensor.
  sensorId?: string | null;
  sensorAssociadoEm?: Date | null;
  correcaoPp?: number;
}

export type ResultadoContentor =
  { tipo: 'sincronizado' } | { tipo: 'invalido'; motivo: string };

const OPS: string[] = ['CRIADO', 'ALTERADO', 'REMOVIDO'];
const finito = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

@Injectable()
export class SincronizacaoContentores {
  private readonly logger = new Logger(SincronizacaoContentores.name);

  constructor(
    private readonly repositorio: ContentoresRepository,
    private readonly publicador: Publicador,
  ) {}

  // shortcut: no version field, so two quick changes to one container handled by two replicas can apply out of order, and events missed during a long outage are not backfilled from core; add a version/updated_at to the event and a core resync endpoint if that matters.
  async processarContentor(
    topico: string,
    payload: Buffer | string,
  ): Promise<ResultadoContentor> {
    const validacao = this.validar(payload.toString());
    if ('motivo' in validacao) {
      // The publisher is our own core service: a bad event is a bug to find in the logs, so it is acked, not retried.
      this.logger.warn(
        JSON.stringify({
          evento: 'evento_contentor_invalido',
          motivo: validacao.motivo,
          topico,
        }),
      );
      return { tipo: 'invalido', motivo: validacao.motivo };
    }
    const alertasResolvidos = await this.repositorio.executar((tx) =>
      this.aplicar(tx, validacao),
    );
    // After COMMIT, as pickups do: a screen never sees a change that was rolled back.
    await publicarAlertas(
      this.publicador,
      TOPICO_ALERTA_ATUALIZADO,
      alertasResolvidos,
    );
    return { tipo: 'sincronizado' };
  }

  // Returns the alerts it resolved, to publish once the transaction has committed.
  private async aplicar(
    tx: TxContentores,
    e: EventoContentor,
  ): Promise<Alerta[]> {
    const atual = await tx.obter(e.contentorId);

    if (e.op === 'REMOVIDO') {
      if (!atual) return [];
      await tx.atualizar(e.contentorId, {
        // A repeated REMOVIDO keeps the original removal time.
        removidoEm: atual.removidoEm ?? new Date(),
        sensorId: null,
        sensorAssociadoEm: null,
      });
      // No reading or pickup will ever close a removed bin's alerts (KAN-104).
      return tx.resolverAlertasAbertos(e.contentorId);
    }

    if (!e.contentor) {
      // Calibration only: touches sensor_id and correcao_pp of an existing row.
      if (!atual) {
        this.logger.warn(
          JSON.stringify({
            evento: 'evento_contentor_desconhecido',
            contentor_id: e.contentorId,
          }),
        );
        return [];
      }
      const sensorId = e.sensorId === undefined ? atual.sensorId : e.sensorId;
      if (sensorId) await tx.libertarSensor(sensorId, e.contentorId);
      const mudou = sensorId !== atual.sensorId;
      await tx.atualizar(e.contentorId, {
        sensorId,
        // A new sensor never inherits the previous sensor's association date.
        ...(mudou && {
          sensorAssociadoEm: sensorId ? (e.sensorAssociadoEm ?? null) : null,
        }),
        correcaoPp: this.correcao(e, atual, sensorId),
      });
      return [];
    }

    const sensorId = e.sensorId ?? null;
    if (sensorId) await tx.libertarSensor(sensorId, e.contentorId);
    const mesmoSensor = atual?.sensorId === sensorId;
    const dados = {
      zona: e.contentor.zona,
      latitude: e.contentor.latitude,
      longitude: e.contentor.longitude,
      limiarAviso: e.contentor.limiarAviso,
      limiarCritico: e.contentor.limiarCritico,
      sensorId,
      sensorAssociadoEm: sensorId
        ? e.sensorAssociadoEm !== undefined
          ? e.sensorAssociadoEm
          : mesmoSensor
            ? (atual?.sensorAssociadoEm ?? null)
            : null
        : null,
      correcaoPp: this.correcao(e, atual, sensorId),
      removidoEm: null,
    };
    if (atual) await tx.atualizar(e.contentorId, dados);
    else {
      await tx.criar({
        contentorId: e.contentorId,
        ultimaRecolha: e.contentor.ultimaRecolha,
        ...dados,
      });
    }
    return [];
  }

  // Set by the event; reset when the sensor changes (the old calibration belonged to the old sensor); kept otherwise.
  private correcao(
    e: EventoContentor,
    atual: CopiaContentorSync | null,
    sensorId: string | null,
  ): number {
    if (e.correcaoPp !== undefined) return e.correcaoPp;
    return atual && atual.sensorId === sensorId ? atual.correcaoPp : 0;
  }

  // Only the fields this consumer uses are checked; capacidade_l and the rest are ignored.
  private validar(texto: string): { motivo: string } | EventoContentor {
    const objeto = lerObjetoJson(texto);
    if ('motivo' in objeto) return objeto;
    const { op, contentor_id, contentor, sensor_id, correcao_pp } =
      objeto.corpo;
    if (typeof contentor_id !== 'string' || contentor_id === '') {
      return { motivo: 'contentor_id em falta ou inválido' };
    }
    if (op !== undefined && (typeof op !== 'string' || !OPS.includes(op))) {
      return { motivo: 'op inválida' };
    }
    if (sensor_id !== undefined && sensor_id !== null) {
      if (typeof sensor_id !== 'string' || sensor_id === '') {
        return { motivo: 'sensor_id inválido' };
      }
    }
    const associadoEm = this.lerAssociadoEm(objeto.corpo.sensor_associado_em);
    if (associadoEm === 'invalido') {
      return {
        motivo: 'sensor_associado_em tem de ser uma data-hora ISO 8601 ou null',
      };
    }
    if (correcao_pp !== undefined && !finito(correcao_pp)) {
      return { motivo: 'correcao_pp tem de ser um número' };
    }
    const evento: EventoContentor = {
      op: op as Op | undefined,
      contentorId: contentor_id,
      sensorId: sensor_id,
      sensorAssociadoEm: associadoEm,
      correcaoPp: correcao_pp,
    };
    if (op === 'REMOVIDO') return evento;

    if (contentor === undefined && op === undefined) return evento;
    const dados = this.lerContentor(contentor);
    if ('motivo' in dados) {
      return contentor === undefined
        ? { motivo: `contentor em falta para a op ${op}` }
        : dados;
    }
    return { ...evento, op: op as Op | undefined, contentor: dados };
  }

  private lerAssociadoEm(valor: unknown): Date | null | undefined | 'invalido' {
    if (valor === undefined || valor === null) return valor;
    return (typeof valor === 'string' ? lerDataIso(valor) : null) ?? 'invalido';
  }

  private lerContentor(valor: unknown): { motivo: string } | DadosContentor {
    if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) {
      return { motivo: 'contentor em falta ou inválido' };
    }
    const c = valor as Record<string, unknown>;
    if (typeof c.zona !== 'string' || c.zona === '') {
      return { motivo: 'contentor.zona em falta ou inválida' };
    }
    const loc = c.localizacao;
    if (!Array.isArray(loc) || loc.length !== 2 || !loc.every(finito)) {
      return {
        motivo:
          'contentor.localizacao tem de ser [latitude, longitude] numéricos',
      };
    }
    if (!finito(c.limiar_aviso) || !finito(c.limiar_critico)) {
      return {
        motivo: 'contentor.limiar_aviso e limiar_critico têm de ser números',
      };
    }
    return {
      zona: c.zona,
      latitude: loc[0],
      longitude: loc[1],
      limiarAviso: c.limiar_aviso,
      limiarCritico: c.limiar_critico,
      ultimaRecolha:
        typeof c.ultima_recolha === 'string'
          ? lerDataIso(c.ultima_recolha)
          : null,
    };
  }
}
