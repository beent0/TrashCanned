import { BadGatewayException, HttpException, Injectable } from '@nestjs/common';
import { getInternalServiceToken } from './auth.types';

const TTL_OMISSAO_MS = 30_000;

interface EntradaCache {
  ativo: boolean;
  expiraEm: number;
}

@Injectable()
export class UtilizadorAtivoService {
  private readonly cache = new Map<number, EntradaCache>();
  private readonly inFlight = new Map<number, Promise<boolean>>();
  private readonly versoes = new Map<number, number>();

  private getCoreUrl(): string {
    return process.env.CORE_URL ?? 'http://localhost:3000';
  }

  private getTtlMs(): number {
    const raw = process.env.UTILIZADOR_ATIVO_CACHE_TTL_MS;
    if (raw !== undefined && raw.trim() !== '') {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed > 0) {
        return parsed;
      }
    }
    return TTL_OMISSAO_MS;
  }

  definirEstado(utilizadorId: number, ativo: boolean): void {
    const proximaVersao = (this.versoes.get(utilizadorId) ?? 0) + 1;
    this.versoes.set(utilizadorId, proximaVersao);
    this.inFlight.delete(utilizadorId);
    this.cache.set(utilizadorId, {
      ativo,
      expiraEm: Date.now() + this.getTtlMs(),
    });
  }

  limparCache(): void {
    this.cache.clear();
    this.inFlight.clear();
    this.versoes.clear();
  }

  async estaAtivo(utilizadorId: number): Promise<boolean> {
    const agora = Date.now();
    const emCache = this.cache.get(utilizadorId);
    if (emCache && emCache.expiraEm > agora) {
      return emCache.ativo;
    }

    const pendente = this.inFlight.get(utilizadorId);
    if (pendente) {
      return pendente;
    }

    const versaoInicio = this.versoes.get(utilizadorId) ?? 0;
    const pedido = this.consultarCore(utilizadorId, versaoInicio);
    this.inFlight.set(utilizadorId, pedido);

    try {
      return await pedido;
    } finally {
      if (this.inFlight.get(utilizadorId) === pedido) {
        this.inFlight.delete(utilizadorId);
      }
    }
  }

  private async consultarCore(
    utilizadorId: number,
    versaoInicio: number,
  ): Promise<boolean> {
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

    let ativo: boolean;
    if (resposta.status === 404) {
      ativo = false;
    } else if (!resposta.ok) {
      throw new HttpException(
        'Erro ao verificar estado do utilizador.',
        resposta.status,
      );
    } else {
      const dados = (await resposta.json().catch(() => ({}))) as {
        ativo?: unknown;
      };
      ativo = dados.ativo === true;
    }

    if ((this.versoes.get(utilizadorId) ?? 0) === versaoInicio) {
      this.cache.set(utilizadorId, {
        ativo,
        expiraEm: Date.now() + this.getTtlMs(),
      });
    }

    return ativo;
  }
}
