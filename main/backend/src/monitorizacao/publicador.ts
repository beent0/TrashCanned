// Abstract classes double as Nest injection tokens; MqttService is the implementation.
export abstract class Publicador {
  abstract publicar(topico: string, objeto: unknown): Promise<void>;
}
