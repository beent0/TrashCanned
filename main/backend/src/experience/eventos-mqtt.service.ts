import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { connect, MqttClient } from 'mqtt';
import { EstadoMqtt } from '../estado-mqtt';
import { terminarClienteMqtt } from '../terminar-mqtt';
import {
  TOPICO_NIVEL_ATUALIZADO,
  TOPICO_RECOLHA_REGISTADA,
  TOPICO_UTILIZADOR_ATUALIZADO,
} from '../monitorizacao/topicos';
import { EventosGateway } from './eventos.gateway';

// No $share: every replica needs every event for its own browsers (KAN-46, KAN-102).
const SUBSCRICOES = [
  TOPICO_NIVEL_ATUALIZADO,
  'eventos/alerta/#',
  'eventos/rota/#',
  TOPICO_RECOLHA_REGISTADA,
  TOPICO_UTILIZADOR_ATUALIZADO,
];

@Injectable()
export class EventosMqttService
  implements OnModuleInit, OnApplicationShutdown, EstadoMqtt
{
  private readonly logger = new Logger(EventosMqttService.name);
  private cliente?: MqttClient;

  constructor(private readonly gateway: EventosGateway) {}

  onModuleInit(): void {
    if (!process.env.MQTT_URL) {
      this.logger.warn(
        'MQTT_URL não definido: eventos em tempo real desligados',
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
      // Clean session: missed events go to browsers that were disconnected too, and they reload over REST.
      clean: true,
      clientId: `svc-experience-${process.env.HOSTNAME ?? 'local'}`,
    });
    cliente.on('message', (topico, mensagem) =>
      this.gateway.entregar(topico, mensagem),
    );
    cliente.on('error', (erro) =>
      this.logger.error(
        JSON.stringify({ evento: 'erro_mqtt', erro: erro.message }),
      ),
    );
    cliente.on('connect', () => {
      cliente.subscribe(SUBSCRICOES, { qos: 1 }, (erro) => {
        if (erro)
          this.logger.error(
            JSON.stringify({ evento: 'erro_subscricao', erro: erro.message }),
          );
      });
    });
    this.cliente = cliente;
  }

  // After the HTTP server closed (Nest runs this after dispose), so requests in flight keep their connections (KAN-74).
  async onApplicationShutdown(): Promise<void> {
    if (this.cliente) await terminarClienteMqtt(this.cliente, this.logger);
  }

  ligado(): boolean {
    return this.cliente?.connected ?? false;
  }
}
