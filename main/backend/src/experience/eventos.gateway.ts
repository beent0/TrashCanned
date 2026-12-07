import { Logger } from '@nestjs/common';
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
import { lerObjetoJson } from '../monitorizacao/objeto-json';
import {
  TOPICO_ALERTA_ATUALIZADO,
  TOPICO_ALERTA_CRIADO,
  TOPICO_NIVEL_ATUALIZADO,
  TOPICO_RECOLHA_REGISTADA,
  TOPICO_ROTA_ATUALIZADA,
  TOPICO_ROTA_GERADA,
} from '../monitorizacao/topicos';

const TOKEN_INVALIDO = 'Token em falta, expirado ou inválido.';

// Tokens from core always carry exp (expiresIn: 3600); one without it is refused, as there is no moment to disconnect at.
type TokenVerificado = JwtUserPayload & { exp: number };

// Levels and alerts: the roles that act on them (ADMIN gets no live events).
const PARA_PERFIS = new Set([
  TOPICO_NIVEL_ATUALIZADO,
  TOPICO_ALERTA_CRIADO,
  TOPICO_ALERTA_ATUALIZADO,
]);
const PERFIS_OPERACIONAIS = [
  `role:${Role.SUPERVISOR}`,
  `role:${Role.OPERADOR}`,
  `role:${Role.TECNICO}`,
];

// Route and pickup events: supervisors, plus only the operator named in the payload.
const DO_OPERADOR = new Set([
  TOPICO_ROTA_GERADA,
  TOPICO_ROTA_ATUALIZADA,
  TOPICO_RECOLHA_REGISTADA,
]);

// Relays MQTT events to the browsers connected to this replica (KAN-46).
@WebSocketGateway({ path: '/ws', transports: ['websocket'] })
export class EventosGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(EventosGateway.name);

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
    const { utilizador } = socket.data as { utilizador: TokenVerificado };
    void socket.join(`role:${utilizador.role}`);
    if (utilizador.role === Role.OPERADOR) {
      void socket.join(`operador:${utilizador.sub}`);
    }
    // The pod name lets the smoke test check that both replicas serve sockets.
    this.logger.log(
      JSON.stringify({
        evento: 'socket_ligado',
        pod: process.env.HOSTNAME ?? 'local',
        role: utilizador.role,
      }),
    );
    // No refresh token (decision 16): live data stops with the 1-hour session, as REST does.
    const expira = setTimeout(
      () => socket.disconnect(true),
      utilizador.exp * 1000 - Date.now(),
    );
    socket.once('disconnect', () => clearTimeout(expira));
  }

  // Entry point for the MQTT client: one call per message received. Invalid messages are logged and dropped.
  entregar(topico: string, mensagem: Buffer): void {
    const destino = this.destino(topico, mensagem.toString());
    if ('erro' in destino) {
      this.logger.warn(
        JSON.stringify({
          evento: 'mensagem_invalida',
          topico,
          erro: destino.erro,
        }),
      );
      return;
    }
    const nome = topico.replace(/^eventos\//, '').replace('/', '.');
    this.server.to(destino.salas).emit(nome, destino.corpo);
  }

  private destino(
    topico: string,
    texto: string,
  ): { erro: string } | { salas: string[]; corpo: Record<string, unknown> } {
    if (!PARA_PERFIS.has(topico) && !DO_OPERADOR.has(topico)) {
      return { erro: 'Tópico desconhecido' };
    }
    const lido = lerObjetoJson(texto);
    if ('motivo' in lido) return { erro: lido.motivo };
    const { corpo } = lido;
    if (PARA_PERFIS.has(topico)) return { salas: PERFIS_OPERACIONAIS, corpo };
    if (!Number.isInteger(corpo.operador_id)) {
      return { erro: 'operador_id em falta ou inválido' };
    }
    return {
      salas: [
        `role:${Role.SUPERVISOR}`,
        `operador:${String(corpo.operador_id)}`,
      ],
      corpo,
    };
  }

  private async autenticar(socket: Socket): Promise<void> {
    const auth = socket.handshake.auth as { token?: unknown };
    if (typeof auth.token !== 'string' || !auth.token) {
      throw new Error(TOKEN_INVALIDO);
    }
    const utilizador = await this.jwt.verifyAsync<TokenVerificado>(auth.token, {
      secret: getJwtSecret(),
    });
    if (typeof utilizador.exp !== 'number') throw new Error(TOKEN_INVALIDO);
    socket.data = { utilizador };
  }
}
