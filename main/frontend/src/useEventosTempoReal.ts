import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';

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

const TOKEN_INVALIDO = 'Token em falta, expirado ou inválido.';

// One connection per token; KAN-22's map and panels subscribe through this hook.
export function useEventosTempoReal(token: string | null, ouvintes: Ouvintes) {
  const atuais = useRef(ouvintes);
  atuais.current = ouvintes;

  useEffect(() => {
    if (!token) return;
    // WebSocket only: long-polling needs sticky sessions across the 2 experience replicas.
    const socket = io({ path: '/ws', transports: ['websocket'], auth: { token } });
    let jaLigou = false;

    socket.on('connect', () => {
      if (jaLigou) atuais.current.religado?.();
      jaLigou = true;
    });
    socket.on('connect_error', (erro) => {
      if (erro.message === TOKEN_INVALIDO) atuais.current.sessaoExpirada?.();
    });
    // The server drops the socket when the token expires; reconnecting makes the handshake report it.
    socket.on('disconnect', (motivo) => {
      if (motivo === 'io server disconnect') socket.connect();
    });

    socket.on('nivel.atualizado', (e: NivelAtualizadoEvento) =>
      atuais.current.nivelAtualizado?.(e),
    );
    socket.on('alerta.criado', (e: AlertaEvento) => atuais.current.alerta?.(e));
    socket.on('alerta.atualizado', (e: AlertaEvento) => atuais.current.alerta?.(e));
    socket.on('rota.gerada', (e: RotaEvento) => atuais.current.rota?.(e));
    socket.on('rota.atualizada', (e: RotaEvento) => atuais.current.rota?.(e));
    socket.on('recolha.registada', (e: RecolhaRegistadaEvento) =>
      atuais.current.recolhaRegistada?.(e),
    );

    return () => {
      socket.disconnect();
    };
  }, [token]);
}
