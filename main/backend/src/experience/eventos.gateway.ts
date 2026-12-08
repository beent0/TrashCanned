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
import {
  getJwtSecret,
  JwtUserPayload,
  TOKEN_INVALIDO,
} from '../auth/auth.types';
import { lerObjetoJson } from '../monitorizacao/objeto-json';
import {
  TOPICO_ALERTA_ATUALIZADO,
  TOPICO_ALERTA_CRIADO,
  TOPICO_NIVEL_ATUALIZADO,
  TOPICO_RECOLHA_REGISTADA,
  TOPICO_ROTA_ATUALIZADA,
  TOPICO_ROTA_GERADA,
} from '../monitorizacao/topicos';

// Tokens from core always carry exp (expiresIn: 3600); one without it is refused, as there is no moment to disconnect at.
type TokenVerificado = JwtUserPayload & { exp: number };

// Room names: one per role, plus one per operator for their own routes and pickups.
const salaPerfil = (role: Role) => `role:${role}`;
const salaOperador = (operadorId: number) => `operador:${operadorId}`;

// Levels and alerts: the roles that act on them (ADMIN gets no live events).
const TOPICOS_PARA_PERFIS = new Set([
  TOPICO_NIVEL_ATUALIZADO,
  TOPICO_ALERTA_CRIADO,
  TOPICO_ALERTA_ATUALIZADO,
]);
const SALAS_PERFIS_OPERACIONAIS = [
  Role.SUPERVISOR,
  Role.OPERADOR,
  Role.TECNICO,
].map(salaPerfil);

// Route and pickup events: supervisors, plus only the operator named in the payload.
const TOPICOS_DO_OPERADOR = new Set([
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
    void socket.join(salaPerfil(utilizador.role));
    if (utilizador.role === Role.OPERADOR) {
      void socket.join(salaOperador(utilizador.sub));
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
    const destino = this.validarDestino(topico, mensagem.toString());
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

  // Checks the topic and payload, and returns the rooms the event goes to.
  private validarDestino(
    topico: string,
    texto: string,
  ): { erro: string } | { salas: string[]; corpo: Record<string, unknown> } {
    const paraPerfis = TOPICOS_PARA_PERFIS.has(topico);
    if (!paraPerfis && !TOPICOS_DO_OPERADOR.has(topico)) {
      return { erro: 'Tópico desconhecido' };
    }
    const lido = lerObjetoJson(texto);
    if ('motivo' in lido) return { erro: lido.motivo };
    const { corpo } = lido;
    if (paraPerfis) return { salas: SALAS_PERFIS_OPERACIONAIS, corpo };
    const operadorId = corpo.operador_id;
    // A route not assigned yet (just generated, KAN-28) goes to supervisors only;
    // a pickup always has an operator.
    if (operadorId === null && topico !== TOPICO_RECOLHA_REGISTADA) {
      return { salas: [salaPerfil(Role.SUPERVISOR)], corpo };
    }
    if (typeof operadorId !== 'number' || !Number.isInteger(operadorId)) {
      return { erro: 'operador_id em falta ou inválido' };
    }
    return {
      salas: [salaPerfil(Role.SUPERVISOR), salaOperador(operadorId)],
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
