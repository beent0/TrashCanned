import { HttpException, Injectable } from '@nestjs/common';
import { AuthResponseDto, LoginDto, UtilizadorDto } from '../auth/auth.types';
import { LoginRateLimiter } from '../auth/login-rate-limiter';
import { chamarServicoInterno, urlCore } from '../servicos-internos';

@Injectable()
export class ExperienceAuthService {
  constructor(private readonly rateLimiter: LoginRateLimiter) {}

  async login(body: Partial<LoginDto>, ip: string): Promise<AuthResponseDto> {
    this.rateLimiter.check(ip);

    try {
      const dados = await chamarServicoInterno<AuthResponseDto>(
        urlCore(),
        '/process/auth/login',
        { method: 'POST', body: body ?? {} },
      );
      this.rateLimiter.reset(ip);
      return dados;
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() === 401) {
        this.rateLimiter.recordFailure(ip);
      }
      throw err;
    }
  }

  obterPerfil(utilizadorId: number): Promise<UtilizadorDto> {
    return chamarServicoInterno<UtilizadorDto>(
      urlCore(),
      `/process/utilizadores/${utilizadorId}`,
    );
  }
}
