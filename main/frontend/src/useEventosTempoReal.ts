import { useEffect, useRef } from 'react';
import { io, type Socket } from 'socket.io-client';

// Payloads as in openapi_v5.yaml: the gateway forwards the MQTT payload unchanged (KAN-46).
export interface NivelAtualizadoEvento {
  contentor_id: string;
  sensor_id: string;
  nivel_enchimento: number;
  data_hora: string;
}

export interface AlertaEvento {
  id: number;
  tipo: 'CONTENTOR_QUASE_CHEIO' | 'CONTENTOR_CHEIO' | 'SENSOR_SEM_COMUNICACAO';
  estado: 'ATIVO' | 'RECONHECIDO' | 'RESOLVIDO';
  data: string;
  descricao: string;
  contentor_id: string;
  sensor_id: string | null;
  reconhecido_por_id: number | null;
  resolvido_por_id: number | null;
}

export interface RotaEvento {
  id: number;
  estado: 'GERADA' | 'APROVADA' | 'EM_CURSO' | 'CONCLUIDA';
  operador_id: number | null;
  [campo: string]: unknown;
}

export interface RecolhaRegistadaEvento {
  recolha_id: number;
  rota_id: number;
  paragem_id: number;
  operador_id: number;
  contentor_id: string;
  sensor_id: string | null;
  data_hora: string;
}

export interface Ouvintes {
  nivelAtualizado?: (evento: NivelAtualizadoEvento) => void;
  alerta?: (alerta: AlertaEvento) => void;
  rota?: (rota: RotaEvento) => void;
  recolhaRegistada?: (recolha: RecolhaRegistadaEvento) => void;
  // After a reconnect, not the first connect: reload over REST what may have been missed.
  religado?: () => void;
  // The gateway refused the token: same handling as a REST 401.
  sessaoExpirada?: () => void;
}

// Must equal TOKEN_INVALIDO in the backend's auth.types.ts: the handshake refusal is matched on this text.
const TOKEN_INVALIDO = 'Token em falta, expirado ou inválido.';

// One socket per token, shared by every caller of the hook (App today, KAN-22's map and panels later).
let partilhada: { token: string; socket: Socket; utilizadores: number } | null = null;

function obterSocket(token: string): Socket {
  if (partilhada?.token !== token) {
    partilhada?.socket.disconnect();
    // WebSocket only: long-polling needs sticky sessions across the 2 experience replicas.
    const socket = io({ path: '/ws', transports: ['websocket'], auth: { token } });
    // The server drops the socket when the token expires; reconnecting makes the handshake report it.
    socket.on('disconnect', (motivo) => {
      if (motivo === 'io server disconnect') socket.connect();
    });
    partilhada = { token, socket, utilizadores: 0 };
  }
  partilhada.utilizadores += 1;
  return partilhada.socket;
}

function largarSocket(socket: Socket): void {
  if (partilhada?.socket !== socket) return;
  partilhada.utilizadores -= 1;
  if (partilhada.utilizadores === 0) {
    socket.disconnect();
    partilhada = null;
  }
}

export function useEventosTempoReal(token: string | null, ouvintes: Ouvintes) {
  const atuais = useRef(ouvintes);
  atuais.current = ouvintes;

  useEffect(() => {
    if (!token) return;
    const socket = obterSocket(token);
    // A caller that joins an open socket has already loaded its data, so only later connects count as reconnects.
    let jaLigou = socket.connected;

    const ouvintesDoSocket: [string, Parameters<Socket['on']>[1]][] = [
      [
        'connect',
        () => {
          if (jaLigou) atuais.current.religado?.();
          jaLigou = true;
        },
      ],
      [
        'connect_error',
        (erro: Error) => {
          if (erro.message === TOKEN_INVALIDO) atuais.current.sessaoExpirada?.();
        },
      ],
      ['nivel.atualizado', (e: NivelAtualizadoEvento) => atuais.current.nivelAtualizado?.(e)],
      ['alerta.criado', (e: AlertaEvento) => atuais.current.alerta?.(e)],
      ['alerta.atualizado', (e: AlertaEvento) => atuais.current.alerta?.(e)],
      ['rota.gerada', (e: RotaEvento) => atuais.current.rota?.(e)],
      ['rota.atualizada', (e: RotaEvento) => atuais.current.rota?.(e)],
      ['recolha.registada', (e: RecolhaRegistadaEvento) => atuais.current.recolhaRegistada?.(e)],
    ];
    for (const [evento, ouvinte] of ouvintesDoSocket) socket.on(evento, ouvinte);

    return () => {
      for (const [evento, ouvinte] of ouvintesDoSocket) socket.off(evento, ouvinte);
      largarSocket(socket);
    };
  }, [token]);
}
