import { Injectable, Logger } from '@nestjs/common';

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
  { duplicada: true } | { duplicada: false; nivelMudou: boolean };

export type ResultadoLeitura =
  | { tipo: 'guardada'; nivelMudou: boolean }
  | { tipo: 'duplicada' }
  | { tipo: 'invalida'; motivo: string };

// Abstract classes double as Nest injection tokens.
export abstract class LeiturasRepository {
  abstract encontrarCopiaPorSensor(
    sensorId: string,
  ): Promise<CopiaSensor | null>;
  abstract guardarLeitura(leitura: NovaLeitura): Promise<ResultadoGuardar>;
}

export abstract class Publicador {
  abstract publicar(topico: string, objeto: unknown): Promise<void>;
}

const TOLERANCIA_FUTURO_MS = 5 * 60_000;
const ISO_DATA_HORA =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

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
    const erro = await this.validar(topico, texto);
    if ('motivo' in erro) {
      await this.rejeitar(topico, texto, erro.motivo);
      return { tipo: 'invalida', motivo: erro.motivo };
    }
    const { copia, nivelMedido, dataHora } = erro;

    const nivelEnchimento = Math.min(
      100,
      Math.max(0, nivelMedido + copia.correcaoPp),
    );
    const guardada = await this.repositorio.guardarLeitura({
      sensorId: copia.sensorId,
      contentorId: copia.contentorId,
      nivelMedido,
      nivelEnchimento,
      dataHora,
    });
    if (guardada.duplicada) return { tipo: 'duplicada' };

    if (guardada.nivelMudou) {
      await this.publicador.publicar('eventos/nivel/atualizado', {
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
    let corpo: unknown;
    try {
      corpo = JSON.parse(texto);
    } catch {
      return { motivo: 'Payload não é JSON válido' };
    }
    if (typeof corpo !== 'object' || corpo === null || Array.isArray(corpo)) {
      return { motivo: 'Payload não é um objeto JSON' };
    }
    const { sensor_id, nivel_enchimento, data_hora } = corpo as Record<
      string,
      unknown
    >;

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
    if (typeof data_hora !== 'string' || !ISO_DATA_HORA.test(data_hora)) {
      return { motivo: 'data_hora tem de ser uma data-hora ISO 8601 com fuso' };
    }
    const dataHora = new Date(data_hora);
    if (Number.isNaN(dataHora.getTime())) {
      return { motivo: 'data_hora tem de ser uma data-hora ISO 8601 com fuso' };
    }
    if (dataHora.getTime() > Date.now() + TOLERANCIA_FUTURO_MS) {
      return { motivo: 'data_hora está mais de 5 minutos no futuro' };
    }

    const idDoTopico = /^sensores\/([^/]+)\/leitura$/.exec(topico)?.[1];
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
    await this.publicador.publicar('erros/leituras', {
      motivo,
      topico,
      payload,
    });
  }
}
