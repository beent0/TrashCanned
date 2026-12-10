import { BadGatewayException, HttpException } from '@nestjs/common';
import { getInternalServiceToken } from './auth/auth.types';

// A stuck service must not hang a request (or hold the route job's lock).
// Above the ORS adapter's own 10 s limit.
const TIMEOUT_MS = 15_000;

// Which of the three deployments this process is (Fase 3, decisão 2); core when SERVICE is unset.
export const servicoAtual = (): string => process.env.SERVICE ?? 'core';

export const urlCore = () => process.env.CORE_URL ?? 'http://localhost:3000';

export const urlMonitorizacao = () =>
  process.env.MONITORIZACAO_URL ?? 'http://localhost:3000';

// Process -> System inside the core pod.
export const urlSystem = () =>
  process.env.SYSTEM_URL ??
  process.env.CORE_URL ??
  `http://127.0.0.1:${process.env.PORT ?? '3000'}`;

// Calls another service's /api/v1 with the internal service token. Network
// errors and timeouts become 502; error answers keep their status and message.
export async function chamarServicoInterno<T>(
  base: string,
  caminho: string,
  init?: { method?: string; body?: unknown; headers?: Record<string, string> },
): Promise<T> {
  let resposta: Response;
  try {
    resposta = await fetch(`${base}/api/v1${caminho}`, {
      method: init?.method ?? 'GET',
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${getInternalServiceToken()}`,
        ...(init?.headers ?? {}),
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new BadGatewayException(`Serviço indisponível: ${caminho}`);
  }
  if (resposta.status === 204) return undefined as T;

  const dados = (await resposta.json().catch(() => ({}))) as
    T | { message?: string | string[] };
  if (!resposta.ok) {
    const mensagem =
      typeof dados === 'object' && dados !== null && 'message' in dados
        ? dados.message
        : undefined;
    throw new HttpException(mensagem ?? `Erro em ${caminho}`, resposta.status);
  }
  return dados as T;
}
