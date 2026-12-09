import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { connect, MqttClient } from 'mqtt';
import { EstadoMqtt } from '../estado-mqtt';
import { IngestaoLeituras } from './ingestao-leituras';
import { Publicador } from './publicador';
import { ProcessamentoRecolhas } from './processamento-recolhas';
import { SincronizacaoContentores } from './sincronizacao-contentores';
import {
  SUBSCRICAO_CONTENTORES,
  SUBSCRICAO_LEITURAS,
  SUBSCRICAO_RECOLHAS,
  TOPICO_CONTENTOR_ATUALIZADO,
  TOPICO_RECOLHA_REGISTADA,
} from './topicos';

@Injectable()
export class MqttService
  extends Publicador
  implements OnModuleInit, OnApplicationShutdown, EstadoMqtt
{
  private readonly logger = new Logger(MqttService.name);
  private cliente?: MqttClient;

  // IngestaoLeituras depends on Publicador (this class), so it is resolved lazily to avoid a cycle.
  constructor(private readonly moduleRef: ModuleRef) {
    super();
  }

  onModuleInit(): void {
    if (!process.env.MQTT_URL) {
      this.logger.warn('MQTT_URL não definido: consumo de leituras desligado');
      return;
    }
    const ingestao = this.moduleRef.get(IngestaoLeituras, { strict: false });
    const recolhas = this.moduleRef.get(ProcessamentoRecolhas, {
      strict: false,
    });
    const contentores = this.moduleRef.get(SincronizacaoContentores, {
      strict: false,
    });
    const processar = (topico: string, mensagem: Buffer): Promise<unknown> => {
      if (topico === TOPICO_RECOLHA_REGISTADA)
        return recolhas.processarRecolha(topico, mensagem);
      if (topico === TOPICO_CONTENTOR_ATUALIZADO)
        return contentores.processarContentor(topico, mensagem);
      return ingestao.processarLeitura(topico, mensagem);
    };
    const cliente = connect(process.env.MQTT_URL, {
      username: process.env.MQTT_USERNAME,
      password: process.env.MQTT_PASSWORD,
      protocolVersion: 5,
      clean: false,
      // Covers reconnects of the same client id: network blips and crash restarts in the same pod (a graceful stop deletes the session).
      properties: { sessionExpiryInterval: 300 },
      // shortcut: a new pod or container gets a new HOSTNAME, so its session is deleted on graceful shutdown; a hard kill (node loss, SIGKILL) leaves an orphan session that takes part of the $share messages until the session expiry above; readings still being processed at shutdown are never acked and are dropped with the session. Use stable client IDs (StatefulSet) and drain in-flight handlers before ending if that loss matters.
      clientId: `svc-monitorizacao-${process.env.HOSTNAME ?? 'local'}`,
      // Acks are sent only after the message is processed: a crash or DB error leaves it un-acked for redelivery.
      customHandleAcks: (topico, mensagem, _pacote, done) => {
        processar(topico, mensagem).then(
          () => done(0),
          (erro: unknown) => {
            this.logger.error(
              JSON.stringify({
                evento: 'erro_ingestao',
                topico,
                erro: String(erro),
              }),
            );
            // shortcut: done(error) skips the PUBACK without stalling the client, but redelivery waits for a reconnect; add a retry loop if needed.
            done(erro instanceof Error ? erro : new Error(String(erro)));
          },
        );
      },
    });
    cliente.on('error', (erro) =>
      this.logger.error(
        JSON.stringify({ evento: 'erro_mqtt', erro: erro.message }),
      ),
    );
    cliente.on('connect', () => {
      cliente.subscribe(
        [SUBSCRICAO_LEITURAS, SUBSCRICAO_RECOLHAS, SUBSCRICAO_CONTENTORES],
        { qos: 1 },
        (erro) => {
          if (erro)
            this.logger.error(
              JSON.stringify({ evento: 'erro_subscricao', erro: erro.message }),
            );
        },
      );
    });
    this.cliente = cliente;
  }

  // After the HTTP server closed (Nest runs this after dispose), so requests in flight keep their connections (KAN-74).
  async onApplicationShutdown(): Promise<void> {
    // Expiry 0 deletes the session, so the broker stops sharing $share messages with this stopped instance.
    await this.cliente?.endAsync(false, {
      properties: { sessionExpiryInterval: 0 },
    });
  }

  ligado(): boolean {
    return this.cliente?.connected ?? false;
  }

  publicar(topico: string, objeto: unknown): Promise<void> {
    if (!this.cliente)
      return Promise.reject(new Error('Cliente MQTT não ligado'));
    // Not awaiting the PUBACK: it arrives on the same stream that is blocked while a reading is being handled (deadlock).
    this.cliente.publish(topico, JSON.stringify(objeto), { qos: 1 }, (erro) => {
      if (erro)
        this.logger.error(
          JSON.stringify({
            evento: 'erro_publicacao',
            topico,
            erro: erro.message,
          }),
        );
    });
    return Promise.resolve();
  }
}
