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

const DEV_JWT_SECRET = 'trashcanned-dev-jwt-secret-change-me';
const DEV_INTERNAL_SERVICE_TOKEN = 'trashcanned-dev-internal-token';

function permitirSegredosDev(): boolean {
  return (
    process.env.ALLOW_DEV_SECRETS === 'true' ||
    process.env.NODE_ENV === 'development' ||
    process.env.NODE_ENV === 'test'
  );
}

export function getJwtSecret(): string {
  const valor = process.env.JWT_SECRET?.trim();
  if (valor) return valor;
  if (permitirSegredosDev()) return DEV_JWT_SECRET;
  throw new Error(
    'JWT_SECRET em falta: defina a variável de ambiente ou ALLOW_DEV_SECRETS=true em desenvolvimento.',
  );
}

export function getInternalServiceToken(): string {
  const valor = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (valor) return valor;
  if (permitirSegredosDev()) return DEV_INTERNAL_SERVICE_TOKEN;
  throw new Error(
    'INTERNAL_SERVICE_TOKEN em falta: defina a variável de ambiente ou ALLOW_DEV_SECRETS=true em desenvolvimento.',
  );
}

export function validarSegredosAuth(): void {
  getJwtSecret();
  getInternalServiceToken();
}
