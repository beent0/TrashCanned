import { Injectable, Logger } from '@nestjs/common';
import {
  Alerta,
  alertaParaEvento,
  avaliarAlertas,
  DecidirAlertas,
} from './alertas';
import { lerDataIso } from './data-iso';
import { lerObjetoJson } from './objeto-json';
import { Publicador } from './publicador';
import {
  TOPICO_ALERTA_ATUALIZADO,
  TOPICO_ALERTA_CRIADO,
  TOPICO_ERROS_LEITURAS,
  TOPICO_LEITURA,
  TOPICO_NIVEL_ATUALIZADO,
} from './topicos';

export interface CopiaSensor {
  contentorId: string;
  sensorId: string;
  sensorAssociadoEm: Date | null;
  correcaoPp: number;
  ultimaComunicacao: Date | null;
}

export interface NovaLeitura {
  sensorId: string;
  contentorId: string;
  nivelMedido: number;
  nivelEnchimento: number;
  dataHora: Date;
}

export type ResultadoGuardar =
  | { duplicada: true }
  | {
      duplicada: false;
      nivelMudou: boolean;
      alertasCriados: Alerta[];
      alertasFechados: Alerta[];
    };

export type ResultadoLeitura =
  | { tipo: 'guardada'; nivelMudou: boolean }
  | { tipo: 'duplicada' }
  | { tipo: 'invalida'; motivo: string };

// Abstract classes double as Nest injection tokens.
export abstract class LeiturasRepository {
  abstract encontrarCopiaPorSensor(
    sensorId: string,
  ): Promise<CopiaSensor | null>;
  // Saves the reading and, in the same transaction, creates and closes the alerts `decidir` returns.
  abstract guardarLeitura(
    leitura: NovaLeitura,
    decidir: DecidirAlertas,
  ): Promise<ResultadoGuardar>;
}

const MOTIVO_DATA_HORA = 'data_hora tem de ser uma data-hora ISO 8601 com fuso';
const TOLERANCIA_FUTURO_MS = 5 * 60_000;

@Injectable()
export class IngestaoLeituras {
  private readonly logger = new Logger(IngestaoLeituras.name);

  constructor(
    private readonly repositorio: LeiturasRepository,
    private readonly publicador: Publicador,
  ) {}

  async processarLeitura(
    topico: string,
    payload: Buffer | string,
  ): Promise<ResultadoLeitura> {
    const texto = payload.toString();
    const validacao = await this.validar(topico, texto);
    if ('motivo' in validacao) {
      await this.rejeitar(topico, texto, validacao.motivo);
      return { tipo: 'invalida', motivo: validacao.motivo };
    }
    const { copia, nivelMedido, dataHora } = validacao;

    const nivelEnchimento = Math.min(
      100,
      Math.max(0, nivelMedido + copia.correcaoPp),
    );
    const leitura = {
      sensorId: copia.sensorId,
      contentorId: copia.contentorId,
      nivelMedido,
      nivelEnchimento,
      dataHora,
    };
    const guardada = await this.repositorio.guardarLeitura(leitura, (estado) =>
      avaliarAlertas(leitura, estado),
    );
    if (guardada.duplicada) return { tipo: 'duplicada' };

    for (const alerta of guardada.alertasFechados) {
      await this.publicador.publicar(
        TOPICO_ALERTA_ATUALIZADO,
        alertaParaEvento(alerta),
      );
    }
    for (const alerta of guardada.alertasCriados) {
      await this.publicador.publicar(
        TOPICO_ALERTA_CRIADO,
        alertaParaEvento(alerta),
      );
    }

    if (guardada.nivelMudou) {
      await this.publicador.publicar(TOPICO_NIVEL_ATUALIZADO, {
        contentor_id: copia.contentorId,
        sensor_id: copia.sensorId,
        nivel_enchimento: nivelEnchimento,
        data_hora: dataHora.toISOString(),
      });
    }
    return { tipo: 'guardada', nivelMudou: guardada.nivelMudou };
  }

  private async validar(
    topico: string,
    texto: string,
  ): Promise<
    | { motivo: string }
    | { copia: CopiaSensor; nivelMedido: number; dataHora: Date }
  > {
    const objeto = lerObjetoJson(texto);
    if ('motivo' in objeto) return objeto;
    const { sensor_id, nivel_enchimento, data_hora } = objeto.corpo;

    if (typeof sensor_id !== 'string' || sensor_id === '') {
      return { motivo: 'sensor_id em falta ou inválido' };
    }
    if (
      typeof nivel_enchimento !== 'number' ||
      !Number.isFinite(nivel_enchimento) ||
      nivel_enchimento < 0 ||
      nivel_enchimento > 100
    ) {
      return { motivo: 'nivel_enchimento tem de ser um número entre 0 e 100' };
    }
    const dataHora =
      typeof data_hora === 'string' ? lerDataIso(data_hora) : null;
    if (!dataHora) {
      return { motivo: MOTIVO_DATA_HORA };
    }
    if (dataHora.getTime() > Date.now() + TOLERANCIA_FUTURO_MS) {
      return { motivo: 'data_hora está mais de 5 minutos no futuro' };
    }

    const idDoTopico = TOPICO_LEITURA.exec(topico)?.[1];
    if (idDoTopico !== sensor_id) {
      return { motivo: 'sensor_id não corresponde ao tópico' };
    }

    const copia = await this.repositorio.encontrarCopiaPorSensor(sensor_id);
    if (!copia) return { motivo: 'Sensor desconhecido' };
    if (copia.sensorAssociadoEm && dataHora < copia.sensorAssociadoEm) {
      return { motivo: 'Leitura anterior à associação atual do sensor' };
    }
    return { copia, nivelMedido: nivel_enchimento, dataHora };
  }

  private async rejeitar(topico: string, payload: string, motivo: string) {
    this.logger.warn(
      JSON.stringify({ evento: 'leitura_invalida', motivo, topico }),
    );
    await this.publicador.publicar(TOPICO_ERROS_LEITURAS, {
      motivo,
      topico,
      payload,
    });
  }
}
