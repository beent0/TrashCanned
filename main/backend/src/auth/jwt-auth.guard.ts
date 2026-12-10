import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import {
  AuthenticatedRequest,
  getJwtSecret,
  JwtUserPayload,
  TOKEN_INVALIDO,
} from './auth.types';
import { IS_PUBLIC_KEY } from './decorators';
import { UtilizadorAtivoService } from './utilizador-ativo.service';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly reflector: Reflector,
    private readonly utilizadorAtivo: UtilizadorAtivoService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      throw new UnauthorizedException(TOKEN_INVALIDO);
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new UnauthorizedException(TOKEN_INVALIDO);
    }

    let payload: JwtUserPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtUserPayload>(token, {
        secret: getJwtSecret(),
      });
    } catch {
      throw new UnauthorizedException(TOKEN_INVALIDO);
    }

    const ativo = await this.utilizadorAtivo.estaAtivo(payload.sub);
    if (!ativo) {
      throw new UnauthorizedException(TOKEN_INVALIDO);
    }

    request.user = payload;
    return true;
  }
}
