import { BadGatewayException, HttpException, Injectable } from '@nestjs/common';
import { getInternalServiceToken, UtilizadorDto } from '../auth/auth.types';
import { PaginaDto } from './inventario.types';
import {
  AuditoriaDto,
  EmpresaCreateDto,
  EmpresaDto,
  UtilizadorCreateDto,
  UtilizadorPatchDto,
} from './utilizadores.types';

interface ErrorPayload {
  message?: string | string[];
}

type PaginaUtilizadores = PaginaDto<UtilizadorDto>;

@Injectable()
export class ProcessUtilizadoresService {
  private getSystemBaseUrl(): string {
    if (process.env.SYSTEM_URL) {
      return process.env.SYSTEM_URL;
    }
    if (process.env.CORE_URL) {
      return process.env.CORE_URL;
    }
    const port = process.env.PORT ?? '3000';
    return `http://127.0.0.1:${port}`;
  }

  private async callSystem<T>(
    path: string,
    init?: RequestInit,
    actorId?: string,
  ): Promise<T> {
    const extraHeaders: Record<string, string> = {};
    if (actorId) {
      extraHeaders['x-actor-id'] = actorId;
    }

    let resposta: Response;
    try {
      resposta = await fetch(
        `${this.getSystemBaseUrl()}/api/v1/system${path}`,
        {
          ...init,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${getInternalServiceToken()}`,
            ...extraHeaders,
            ...(init?.headers ?? {}),
          },
        },
      );
    } catch {
      throw new BadGatewayException('System API de utilizadores indisponível.');
    }

    const dados = (await resposta.json().catch(() => ({}))) as T | ErrorPayload;

    if (!resposta.ok) {
      const message =
        typeof dados === 'object' &&
        dados !== null &&
        'message' in dados &&
        dados.message
          ? dados.message
          : 'Erro na System API de utilizadores.';
      throw new HttpException(message, resposta.status);
    }

    return dados as T;
  }

  listarUtilizadores(filtros: {
    role?: string;
    ativo?: string;
    q?: string;
    page?: string;
    limit?: string;
  }): Promise<PaginaUtilizadores> {
    const params = new URLSearchParams();
    if (filtros.role !== undefined) params.set('role', filtros.role);
    if (filtros.ativo !== undefined) params.set('ativo', filtros.ativo);
    if (filtros.q !== undefined) params.set('q', filtros.q);
    if (filtros.page !== undefined) params.set('page', filtros.page);
    if (filtros.limit !== undefined) params.set('limit', filtros.limit);
    const qs = params.toString();

    return this.callSystem<PaginaUtilizadores>(
      `/utilizadores${qs ? `?${qs}` : ''}`,
    );
  }

  criarUtilizador(
    body: Partial<UtilizadorCreateDto>,
    actorId?: string,
  ): Promise<UtilizadorDto> {
    return this.callSystem<UtilizadorDto>(
      '/utilizadores',
      {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      },
      actorId,
    );
  }

  atualizarUtilizador(
    id: number,
    body: Partial<UtilizadorPatchDto>,
    actorId?: string,
  ): Promise<UtilizadorDto> {
    return this.callSystem<UtilizadorDto>(
      `/utilizadores/${id}`,
      {
        method: 'PATCH',
        body: JSON.stringify(body ?? {}),
      },
      actorId,
    );
  }

  listarEmpresas(): Promise<EmpresaDto[]> {
    return this.callSystem<EmpresaDto[]>('/empresas');
  }

  criarEmpresa(body: Partial<EmpresaCreateDto>): Promise<EmpresaDto> {
    return this.callSystem<EmpresaDto>('/empresas', {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
    });
  }

  listarAuditoria(limit?: string): Promise<AuditoriaDto[]> {
    const qs = limit !== undefined ? `?limit=${encodeURIComponent(limit)}` : '';
    return this.callSystem<AuditoriaDto[]>(`/auditoria${qs}`);
  }
}
