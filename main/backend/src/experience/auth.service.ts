import { BadGatewayException, HttpException, Injectable } from '@nestjs/common';
import {
  AuthResponseDto,
  getInternalServiceToken,
  LoginDto,
  UtilizadorDto,
} from '../auth/auth.types';
import { LoginRateLimiter } from '../auth/login-rate-limiter';

interface ErrorPayload {
  message?: string | string[];
}

@Injectable()
export class ExperienceAuthService {
  constructor(private readonly rateLimiter: LoginRateLimiter) {}

  private getCoreUrl(): string {
    return process.env.CORE_URL ?? 'http://localhost:3000';
  }

  async login(body: Partial<LoginDto>, ip: string): Promise<AuthResponseDto> {
    this.rateLimiter.check(ip);

    let resposta: Response;
    try {
      resposta = await fetch(`${this.getCoreUrl()}/api/v1/process/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      });
    } catch {
      throw new BadGatewayException('Serviço de autenticação indisponível.');
    }

    const dados = (await resposta.json().catch(() => ({}))) as
      AuthResponseDto | ErrorPayload;

    if (!resposta.ok) {
      if (resposta.status === 401) {
        this.rateLimiter.recordFailure(ip);
      }
      const message =
        'message' in dados && dados.message
          ? dados.message
          : 'Erro ao autenticar.';
      throw new HttpException(message, resposta.status);
    }

    this.rateLimiter.reset(ip);
    return dados as AuthResponseDto;
  }

  async obterPerfil(utilizadorId: number): Promise<UtilizadorDto> {
    let resposta: Response;
    try {
      resposta = await fetch(
        `${this.getCoreUrl()}/api/v1/process/utilizadores/${utilizadorId}`,
        {
          headers: {
            Authorization: `Bearer ${getInternalServiceToken()}`,
          },
        },
      );
    } catch {
      throw new BadGatewayException('Serviço de utilizadores indisponível.');
    }

    const dados = (await resposta.json().catch(() => ({}))) as
      UtilizadorDto | ErrorPayload;

    if (!resposta.ok) {
      const message =
        'message' in dados && dados.message
          ? dados.message
          : 'Erro ao obter perfil do utilizador.';
      throw new HttpException(message, resposta.status);
    }

    return dados as UtilizadorDto;
  }
}
