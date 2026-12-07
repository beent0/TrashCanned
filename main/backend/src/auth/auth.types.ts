import { Role } from '@prisma/client';
import { Request } from 'express';

// The one 401 message for a missing, expired or invalid token; the dashboard matches it on the socket handshake.
export const TOKEN_INVALIDO = 'Token em falta, expirado ou inválido.';

export interface JwtUserPayload {
  sub: number;
  email: string;
  role: Role;
}

export interface AuthenticatedRequest extends Request {
  user?: JwtUserPayload;
}

export interface LoginDto {
  email: string;
  password: string;
}

export interface UtilizadorDto {
  id: number;
  nome: string;
  email: string;
  role: Role;
  ativo: boolean;
  empresa: { id: number; nome: string } | null;
}

export interface AuthResponseDto {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  utilizador: UtilizadorDto;
}

export function getJwtSecret(): string {
  return process.env.JWT_SECRET ?? 'trashcanned-dev-jwt-secret-change-me';
}

export function getInternalServiceToken(): string {
  return process.env.INTERNAL_SERVICE_TOKEN ?? 'trashcanned-dev-internal-token';
}
