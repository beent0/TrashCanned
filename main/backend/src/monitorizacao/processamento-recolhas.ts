import { Injectable, Logger } from '@nestjs/common';
import {
  Alerta,
  alertaParaEvento,
  DecisaoRecolha,
  decidirRecolha,
  EstadoRecolha,
} from './alertas';
import { lerDataIso } from './data-iso';
import { Publicador } from './ingestao-leituras';
import { TOPICO_ALERTA_ATUALIZADO } from './topicos';

export type DecidirRecolha = (estado: EstadoRecolha) => DecisaoRecolha;

export type ResultadoRegistarRecolha =
  { desconhecido: true } | { desconhecido: false; alertasFechados: Alerta[] };

export type ResultadoRecolha =
  | { tipo: 'registada'; alertasFechados: number }
  | { tipo: 'invalida'; motivo: string };

export abstract class RecolhasRepository {
  // In one transaction: locks the container's copy row, applies what `decidir` returns, and returns the closed alerts.
  abstract registarRecolha(
    contentorId: string,
    decidir: DecidirRecolha,
  ): Promise<ResultadoRegistarRecolha>;
}

@Injectable()
export class ProcessamentoRecolhas {
  private readonly logger = new Logger(ProcessamentoRecolhas.name);

  constructor(
    private readonly repositorio: RecolhasRepository,
    private readonly publicador: Publicador,
  ) {}

  async processarRecolha(
    topico: string,
    payload: Buffer | string,
  ): Promise<ResultadoRecolha> {
    const validacao = this.validar(payload.toString());
    if ('motivo' in validacao) return this.rejeitar(topico, validacao.motivo);
    const { contentorId, dataHora } = validacao;

    const r = await this.repositorio.registarRecolha(contentorId, (estado) =>
      decidirRecolha(dataHora, estado),
    );
    if (r.desconhecido) return this.rejeitar(topico, 'Contentor desconhecido');
    for (const alerta of r.alertasFechados) {
      await this.publicador.publicar(
        TOPICO_ALERTA_ATUALIZADO,
        alertaParaEvento(alerta),
      );
    }
    return { tipo: 'registada', alertasFechados: r.alertasFechados.length };
  }

  // Only the fields this consumer uses are checked; recolha_id, rota_id and the rest are ignored.
  private validar(
    texto: string,
  ): { motivo: string } | { contentorId: string; dataHora: Date } {
    let corpo: unknown;
    try {
      corpo = JSON.parse(texto);
    } catch {
      return { motivo: 'Payload não é JSON válido' };
    }
    if (typeof corpo !== 'object' || corpo === null || Array.isArray(corpo)) {
      return { motivo: 'Payload não é um objeto JSON' };
    }
    const { contentor_id, data_hora } = corpo as Record<string, unknown>;
    if (typeof contentor_id !== 'string' || contentor_id === '') {
      return { motivo: 'contentor_id em falta ou inválido' };
    }
    const dataHora =
      typeof data_hora === 'string' ? lerDataIso(data_hora) : null;
    if (!dataHora) {
      return { motivo: 'data_hora tem de ser uma data-hora ISO 8601 com fuso' };
    }
    return { contentorId: contentor_id, dataHora };
  }

  // The publisher is our own core service: a bad event is a bug to find in the logs, so it is acked, not retried.
  private rejeitar(topico: string, motivo: string): ResultadoRecolha {
    this.logger.warn(
      JSON.stringify({ evento: 'recolha_invalida', motivo, topico }),
    );
    return { tipo: 'invalida', motivo };
  }
}
