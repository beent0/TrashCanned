// What readiness needs from a service's MQTT client (KAN-74): whether it is connected to the broker right now.
export abstract class EstadoMqtt {
  abstract ligado(): boolean;
}
