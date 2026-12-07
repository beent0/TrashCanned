import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import {
  OnGatewayConnection,
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { getJwtSecret, JwtUserPayload } from '../auth/auth.types';

const TOKEN_INVALIDO = 'Token em falta, expirado ou inválido.';

// Relays MQTT events to the browsers connected to this replica (KAN-46).
@WebSocketGateway({ path: '/ws', transports: ['websocket'] })
export class EventosGateway implements OnGatewayInit, OnGatewayConnection {
  @WebSocketServer()
  private readonly server!: Server;

  constructor(private readonly jwt: JwtService) {}

  // Middleware rather than handleConnection, so a refusal reaches the client as connect_error with the REST message.
  afterInit(server: Server): void {
    server.use((socket, next) => {
      this.autenticar(socket).then(
        () => next(),
        () => next(new Error(TOKEN_INVALIDO)),
      );
    });
  }

  handleConnection(socket: Socket): void {
    const { utilizador } = socket.data as { utilizador: JwtUserPayload };
    void socket.join(`role:${utilizador.role}`);
  }

  // Entry point for the MQTT client: one call per message received.
  entregar(topico: string, mensagem: Buffer): void {
    const nome = topico.replace(/^eventos\//, '').replace('/', '.');
    this.server
      .to([
        `role:${Role.SUPERVISOR}`,
        `role:${Role.OPERADOR}`,
        `role:${Role.TECNICO}`,
      ])
      .emit(nome, JSON.parse(mensagem.toString()));
  }

  private async autenticar(socket: Socket): Promise<void> {
    const auth = socket.handshake.auth as { token?: unknown };
    if (typeof auth.token !== 'string' || !auth.token) {
      throw new Error(TOKEN_INVALIDO);
    }
    const utilizador = await this.jwt.verifyAsync<JwtUserPayload>(auth.token, {
      secret: getJwtSecret(),
    });
    socket.data = { utilizador };
  }
}
