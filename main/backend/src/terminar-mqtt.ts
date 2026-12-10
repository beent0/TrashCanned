import { Logger } from '@nestjs/common';
import { MqttClient } from 'mqtt';
import { comTimeout } from './com-timeout';

// Cap on a graceful end at shutdown: a broker that seems connected but no longer answers must not hold the pod
// past its 30 s grace period (KAN-74).
export const ESPERA_MAXIMA_FIM_MQTT_MS = 2_000;

type OpcoesFim = Parameters<MqttClient['endAsync']>[1];

// Ends an MQTT client at shutdown without ever waiting on the broker for long. A graceful end waits for queued
// packets: disconnected, they wait for a reconnect that may never come, so it is forced straight away; connected
// but unanswered, it is capped and then the socket is destroyed. A second end() would not do: mqtt.js returns at
// once when the client is already disconnecting.
export async function terminarClienteMqtt(
  cliente: MqttClient,
  logger: Logger,
  opcoes?: OpcoesFim,
): Promise<void> {
  if (!cliente.connected) {
    await cliente.endAsync(true, opcoes);
    return;
  }
  try {
    await comTimeout(
      cliente.endAsync(false, opcoes),
      ESPERA_MAXIMA_FIM_MQTT_MS,
    );
  } catch (erro) {
    logger.warn(
      JSON.stringify({ evento: 'fim_mqtt_forcado', erro: String(erro) }),
    );
    cliente.stream?.destroy();
  }
}
