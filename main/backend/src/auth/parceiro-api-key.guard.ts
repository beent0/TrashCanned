import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import type { Request } from 'express';

export const CHAVE_PARCEIRO_INVALIDA =
  'Chave de integração inválida ou em falta.';

function lerChavesConfiguradas(): string[] {
  const bruto =
    process.env.PARCEIRO_API_KEYS ?? process.env.PARCEIRO_API_KEY ?? '';
  return bruto
    .split(',')
    .map((chave) => chave.trim())
    .filter((chave) => chave.length > 0);
}

function chavesIguais(recebida: string, esperada: string): boolean {
  const a = Buffer.from(recebida, 'utf8');
  const b = Buffer.from(esperada, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

@Injectable()
export class ParceiroApiKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const cabecalho = request.headers['x-api-key'];
    const chave = typeof cabecalho === 'string' ? cabecalho.trim() : '';

    if (!chave) {
      throw new UnauthorizedException(CHAVE_PARCEIRO_INVALIDA);
    }

    const validas = lerChavesConfiguradas();
    if (validas.length === 0 || !validas.some((v) => chavesIguais(chave, v))) {
      throw new UnauthorizedException(CHAVE_PARCEIRO_INVALIDA);
    }

    return true;
  }
}
