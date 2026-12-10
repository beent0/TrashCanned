import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { connect, MqttClient } from 'mqtt';
import { comTimeout } from '../com-timeout';
import { EstadoMqtt } from '../estado-mqtt';
import { terminarClienteMqtt } from '../terminar-mqtt';
import { VerificacaoBaseDados } from '../prisma/verificacao-base-dados';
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

// Cap on waiting for handlers at shutdown: a hanging database must not hold the pod past its 30 s grace period.
const ESPERA_MAXIMA_PROCESSAMENTO_MS = 10_000;
// Cap on the unsubscribe at shutdown: a broker that seems connected but no longer answers must not hold the pod
// either (the end has its own cap in terminarClienteMqtt). 5 s unready + HTTP drain + 2 + 10 + 2 s stays inside 30 s.
const ESPERA_MAXIMA_UNSUBSCRIBE_MS = 2_000;

// Until the database first answers, readings would only fail and sit un-acked: wait and retry this often.
const INTERVALO_VERIFICACAO_BASE_DADOS_MS = 2_000;

const SUBSCRICOES = [
  SUBSCRICAO_LEITURAS,
  SUBSCRICAO_RECOLHAS,
  SUBSCRICAO_CONTENTORES,
];

@Injectable()
export class MqttService
  extends Publicador
  implements OnModuleInit, OnApplicationShutdown, EstadoMqtt
{
  private readonly logger = new Logger(MqttService.name);
  private cliente?: MqttClient;
  // Handlers still processing a message, each up to its ack: shutdown waits for them (KAN-74).
  private readonly emProcessamento = new Set<Promise<void>>();
  // Set once shutdown starts: a reconnect while draining must not rejoin the $share groups.
  private encerrando = false;
  // The database answered once: later reconnects subscribe straight away.
  private baseDadosConfirmada = false;
  private temporizadorBaseDados?: NodeJS.Timeout;
  // A database check of the consumer gate is running; it subscribes when it answers.
  private aVerificarBaseDados = false;

  // IngestaoLeituras depends on Publicador (this class), so it is resolved lazily to avoid a cycle.
  constructor(
    private readonly moduleRef: ModuleRef,
    private readonly baseDados: VerificacaoBaseDados,
  ) {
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
      // A refused CONNACK (e.g. Not authorized before mosquitto-init created this user) would otherwise stop
      // mqtt.js reconnecting for good, leaving the pod unready (KAN-74).
      reconnectOnConnackError: true,
      clean: false,
      // Covers reconnects of the same client id: network blips and crash restarts in the same pod (a graceful stop deletes the session).
      properties: { sessionExpiryInterval: 300 },
      // shortcut: a new pod or container gets a new HOSTNAME, so its session is deleted on graceful shutdown (after draining, see onApplicationShutdown); a hard kill (node loss, SIGKILL) leaves an orphan session that takes part of the $share messages until the session expiry above, and the readings it was processing are never acked and are dropped with it. Use stable client IDs (StatefulSet) if that loss matters.
      clientId: `svc-monitorizacao-${process.env.HOSTNAME ?? 'local'}`,
      // Acks are sent only after the message is processed: a crash or DB error leaves it un-acked for redelivery.
      customHandleAcks: (topico, mensagem, _pacote, done) => {
        const tratamento = processar(topico, mensagem).then(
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
        this.emProcessamento.add(tratamento);
        void tratamento.finally(() => this.emProcessamento.delete(tratamento));
      },
    });
    cliente.on('error', (erro) =>
      this.logger.error(
        JSON.stringify({ evento: 'erro_mqtt', erro: erro.message }),
      ),
    );
    cliente.on('connect', () => {
      // Back during shutdown (the unsubscribe was skipped while the broker was down): the resumed session still
      // holds the $share subscriptions, so leave them; readings already delivered are drained as usual.
      if (this.encerrando) {
        void this.sairDosGrupos(cliente);
        return;
      }
      void this.subscreverComBaseDados(cliente);
    });
    this.cliente = cliente;
  }

  // After the HTTP server closed (Nest runs this after dispose), so requests in flight keep their connections (KAN-74).
  async onApplicationShutdown(): Promise<void> {
    clearTimeout(this.temporizadorBaseDados);
    if (!this.cliente) return;
    this.encerrando = true;
    // Disconnected, mqtt.js would queue the unsubscribe (and a graceful end would wait on it) until a reconnect
    // that may never come: skip it and force the end. The session then expires on its own (sessionExpiryInterval).
    const ligado = this.cliente.connected;
    // Leave the $share groups first: new messages go to the live replicas while this one finishes its own.
    if (ligado) await this.sairDosGrupos(this.cliente);
    // Finish and ack what was already delivered, or it is dropped with the session below.
    await this.esperarProcessamento();
    // Expiry 0 deletes the session, so the broker stops sharing $share messages with this stopped instance.
    await terminarClienteMqtt(this.cliente, this.logger, {
      properties: { sessionExpiryInterval: 0 },
    });
  }

  // Joins the $share groups only once the database answers (KAN-74): readings taken before that (fresh install,
  // migrations still running) would fail and stay un-acked on this session until a reconnect.
  // shortcut: only the first check gates; a database outage later behaves as before (see done(error) above).
  private async subscreverComBaseDados(cliente: MqttClient): Promise<void> {
    clearTimeout(this.temporizadorBaseDados);
    // A check already running subscribes when it answers: another connect must not start a parallel loop.
    if (this.encerrando || this.aVerificarBaseDados) return;
    if (!this.baseDadosConfirmada) {
      this.aVerificarBaseDados = true;
      try {
        await this.baseDados.verificar();
        this.baseDadosConfirmada = true;
      } catch (erro) {
        this.logger.warn(
          JSON.stringify({
            evento: 'base_dados_indisponivel_subscricao_adiada',
            erro: String(erro),
          }),
        );
        if (this.encerrando) return;
        this.temporizadorBaseDados = setTimeout(
          () => void this.subscreverComBaseDados(cliente),
          INTERVALO_VERIFICACAO_BASE_DADOS_MS,
        );
        return;
      } finally {
        this.aVerificarBaseDados = false;
      }
    }
    // Disconnected meanwhile: the next connect event subscribes.
    if (this.encerrando || !cliente.connected) return;
    cliente.subscribe(SUBSCRICOES, { qos: 1 }, (erro) => {
      if (erro)
        this.logger.error(
          JSON.stringify({ evento: 'erro_subscricao', erro: erro.message }),
        );
    });
  }

  // Never throws, and never waits on the broker past the cap.
  private async sairDosGrupos(cliente: MqttClient): Promise<void> {
    try {
      await comTimeout(
        cliente.unsubscribeAsync(SUBSCRICOES),
        ESPERA_MAXIMA_UNSUBSCRIBE_MS,
      );
    } catch (erro) {
      this.logger.warn(
        JSON.stringify({ evento: 'erro_unsubscribe', erro: String(erro) }),
      );
    }
  }

  private async esperarProcessamento(): Promise<void> {
    const prazo = Date.now() + ESPERA_MAXIMA_PROCESSAMENTO_MS;
    try {
      // Re-read the set until it is empty: QoS 1 messages the broker sent before handling the unsubscribe
      // arrive after the wait started.
      while (this.emProcessamento.size > 0) {
        await comTimeout(
          Promise.allSettled([...this.emProcessamento]),
          Math.max(0, prazo - Date.now()),
        );
      }
    } catch {
      this.logger.warn(
        JSON.stringify({
          evento: 'encerramento_com_leituras_pendentes',
          pendentes: this.emProcessamento.size,
        }),
      );
    }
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
