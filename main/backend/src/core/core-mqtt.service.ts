import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { randomBytes, randomUUID } from 'crypto';
import { connect, MqttClient } from 'mqtt';
import { EstadoMqtt } from '../estado-mqtt';
import { terminarClienteMqtt } from '../terminar-mqtt';
import {
  PublicadorCicloVidaRotas,
  RecolhaRegistadaEvento,
} from './ciclo-vida-rotas';
import { PublicadorRotas } from './geracao-rotas';
import { ContentorAtualizadoEvento } from './inventario.types';
import { RotaDto } from './rotas.types';
import {
  ROLE_MQTT_SENSOR,
  TOPICO_CONTENTOR_ATUALIZADO,
  TOPICO_DYNSEC_CONTROL,
  TOPICO_DYNSEC_RESPONSE,
  TOPICO_RECOLHA_REGISTADA,
  TOPICO_ROTA_ATUALIZADA,
  TOPICO_ROTA_GERADA,
  TOPICO_UTILIZADOR_ATUALIZADO,
} from './topicos';
import { UtilizadorAtualizadoEvento } from './utilizadores.types';

interface DynsecCommandResponse {
  command?: string;
  error?: string;
  correlationData?: string;
}

interface DynsecResponsePayload {
  responses?: DynsecCommandResponse[];
}

interface PendingDynsecRequest {
  expectedCount: number;
  responses: DynsecCommandResponse[];
  resolve: () => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

@Injectable()
export class CoreMqttService
  implements
    OnModuleInit,
    OnApplicationShutdown,
    PublicadorRotas,
    PublicadorCicloVidaRotas,
    EstadoMqtt
{
  private readonly logger = new Logger(CoreMqttService.name);
  private cliente?: MqttClient;
  private readonly pending = new Map<string, PendingDynsecRequest>();

  onModuleInit(): void {
    if (!process.env.MQTT_URL) {
      this.logger.warn(
        'MQTT_URL não definido: publicação de eventos e dynamic security desligados',
      );
      return;
    }

    const cliente = connect(process.env.MQTT_URL, {
      username: process.env.MQTT_USERNAME,
      password: process.env.MQTT_PASSWORD,
      protocolVersion: 5,
      // A refused CONNACK (e.g. Not authorized before mosquitto-init created this user) would otherwise stop
      // mqtt.js reconnecting for good, leaving the pod unready (KAN-74).
      reconnectOnConnackError: true,
      clean: true,
      clientId: `svc-core-${process.env.HOSTNAME ?? 'local'}-${randomBytes(3).toString('hex')}`,
    });

    cliente.on('error', (erro) =>
      this.logger.error(
        JSON.stringify({ evento: 'erro_mqtt_core', erro: erro.message }),
      ),
    );

    cliente.on('connect', () => {
      cliente.subscribe(TOPICO_DYNSEC_RESPONSE, { qos: 1 }, (erro) => {
        if (erro) {
          this.logger.error(
            JSON.stringify({
              evento: 'erro_subscricao_dynsec',
              erro: erro.message,
            }),
          );
        }
      });
    });

    cliente.on('message', (topico, payload) => {
      if (topico === TOPICO_DYNSEC_RESPONSE) {
        this.handleDynsecResponse(payload);
      }
    });

    this.cliente = cliente;
  }

  // After the HTTP server closed (Nest runs this after dispose), so requests in flight keep their connections (KAN-74).
  async onApplicationShutdown(): Promise<void> {
    for (const [id, req] of this.pending.entries()) {
      clearTimeout(req.timer);
      req.reject(new Error('Serviço MQTT encerrado.'));
      this.pending.delete(id);
    }
    if (this.cliente) await terminarClienteMqtt(this.cliente, this.logger);
  }

  ligado(): boolean {
    return this.cliente?.connected ?? false;
  }

  gerarPasswordSensor(): string {
    return randomBytes(18).toString('base64url');
  }

  async registarClienteSensor(
    sensorId: string,
    password: string,
  ): Promise<void> {
    const correlationId = randomUUID();
    await this.enviarComandosDynsec(
      correlationId,
      [
        {
          command: 'createClient',
          username: sensorId,
          password,
          clientid: sensorId,
          correlationData: correlationId,
        },
        {
          command: 'addClientRole',
          username: sensorId,
          rolename: ROLE_MQTT_SENSOR,
          correlationData: correlationId,
        },
      ],
      false,
    );
  }

  async revogarClienteSensor(sensorId: string): Promise<void> {
    const correlationId = randomUUID();
    await this.enviarComandosDynsec(
      correlationId,
      [
        {
          command: 'deleteClient',
          username: sensorId,
          correlationData: correlationId,
        },
      ],
      true,
    );
  }

  publicarContentorAtualizado(
    evento: ContentorAtualizadoEvento,
  ): Promise<void> {
    return this.publicar(TOPICO_CONTENTOR_ATUALIZADO, evento, {
      contentor_id: evento.contentor_id,
    });
  }

  // Called after the route is committed (KAN-28).
  publicarRotaGerada(rota: RotaDto): Promise<void> {
    return this.publicar(TOPICO_ROTA_GERADA, rota, { rota_id: rota.id });
  }

  // After each lifecycle step is committed (KAN-57).
  publicarRotaAtualizada(rota: RotaDto): Promise<void> {
    return this.publicar(TOPICO_ROTA_ATUALIZADA, rota, { rota_id: rota.id });
  }

  publicarRecolhaRegistada(evento: RecolhaRegistadaEvento): Promise<void> {
    return this.publicar(TOPICO_RECOLHA_REGISTADA, evento, {
      rota_id: evento.rota_id,
      recolha_id: evento.recolha_id,
    });
  }

  publicarUtilizadorAtualizado(
    evento: UtilizadorAtualizadoEvento,
  ): Promise<void> {
    return this.publicar(TOPICO_UTILIZADOR_ATUALIZADO, evento, {
      utilizador_id: evento.utilizador_id,
    });
  }

  private async publicar(
    topico: string,
    evento: object,
    contexto: Record<string, unknown>,
  ): Promise<void> {
    if (!this.cliente) {
      this.logger.warn(
        JSON.stringify({
          evento: 'mqtt_indisponivel_ignorado',
          topico,
          ...contexto,
        }),
      );
      return;
    }

    await new Promise<void>((resolve, reject) => {
      this.cliente!.publish(
        topico,
        JSON.stringify(evento),
        { qos: 1 },
        (erro) => {
          if (erro) {
            this.logger.error(
              JSON.stringify({
                evento: 'erro_publicacao',
                topico,
                erro: erro.message,
              }),
            );
            reject(erro);
            return;
          }
          resolve();
        },
      );
    });
  }

  private async enviarComandosDynsec(
    correlationId: string,
    commands: Record<string, unknown>[],
    ignoreNotFound: boolean,
  ): Promise<void> {
    if (!this.cliente) {
      throw new Error('Cliente MQTT não está ligado para gerir credenciais.');
    }

    const cliente = this.cliente;

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(correlationId);
        reject(
          new Error('Tempo limite excedido ao comunicar com Mosquitto dynsec.'),
        );
      }, 5000);

      this.pending.set(correlationId, {
        expectedCount: commands.length,
        responses: [],
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
        timer,
      });

      cliente.publish(
        TOPICO_DYNSEC_CONTROL,
        JSON.stringify({ commands }),
        { qos: 1 },
        (erro) => {
          if (erro) {
            clearTimeout(timer);
            this.pending.delete(correlationId);
            reject(erro);
          }
        },
      );
    }).catch((err: unknown) => {
      if (
        ignoreNotFound &&
        err instanceof Error &&
        err.message.toLowerCase().includes('not found')
      ) {
        this.logger.warn(
          JSON.stringify({
            evento: 'dynsec_cliente_inexistente',
            detalhe: err.message,
          }),
        );
        return;
      }
      throw err;
    });
  }

  private handleDynsecResponse(payload: Buffer): void {
    let parsed: DynsecResponsePayload;
    try {
      parsed = JSON.parse(payload.toString('utf8')) as DynsecResponsePayload;
    } catch {
      return;
    }

    if (!Array.isArray(parsed.responses)) {
      return;
    }

    for (const item of parsed.responses) {
      const corr = item.correlationData;
      if (typeof corr !== 'string') {
        continue;
      }
      const req = this.pending.get(corr);
      if (!req) {
        continue;
      }

      if (typeof item.error === 'string' && item.error.length > 0) {
        this.pending.delete(corr);
        req.reject(
          new Error(
            `Mosquitto dynsec (${item.command ?? 'cmd'}): ${item.error}`,
          ),
        );
        return;
      }

      req.responses.push(item);
      if (req.responses.length >= req.expectedCount) {
        this.pending.delete(corr);
        req.resolve();
      }
    }
  }
}
