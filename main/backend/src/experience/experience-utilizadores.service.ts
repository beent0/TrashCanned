import { BadGatewayException, HttpException, Injectable } from '@nestjs/common';
import { getInternalServiceToken, UtilizadorDto } from '../auth/auth.types';
import { PaginaDto } from '../core/inventario.types';
import {
  AuditoriaDto,
  EmpresaCreateDto,
  EmpresaDto,
  UtilizadorCreateDto,
  UtilizadorPatchDto,
} from '../core/utilizadores.types';

interface ErrorPayload {
  message?: string | string[];
}

type PaginaUtilizadores = PaginaDto<UtilizadorDto>;

@Injectable()
export class ExperienceUtilizadoresService {
  private getCoreUrl(): string {
    return process.env.CORE_URL ?? 'http://localhost:3000';
  }

  private async callProcess<T>(
    path: string,
    init?: RequestInit,
    actorId?: number,
  ): Promise<T> {
    const extraHeaders: Record<string, string> = {};
    if (actorId !== undefined) {
      extraHeaders['x-actor-id'] = String(actorId);
    }

    let resposta: Response;
    try {
      resposta = await fetch(`${this.getCoreUrl()}/api/v1/process${path}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getInternalServiceToken()}`,
          ...extraHeaders,
          ...(init?.headers ?? {}),
        },
      });
    } catch {
      throw new BadGatewayException(
        'Serviço de gestão de utilizadores indisponível.',
      );
    }

    const dados = (await resposta.json().catch(() => ({}))) as T | ErrorPayload;

    if (!resposta.ok) {
      const message =
        typeof dados === 'object' &&
        dados !== null &&
        'message' in dados &&
        dados.message
          ? dados.message
          : 'Erro no serviço de utilizadores.';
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

    return this.callProcess<PaginaUtilizadores>(
      `/utilizadores${qs ? `?${qs}` : ''}`,
    );
  }

  criarUtilizador(
    body: Partial<UtilizadorCreateDto>,
    actorId?: number,
  ): Promise<UtilizadorDto> {
    return this.callProcess<UtilizadorDto>(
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
    actorId?: number,
  ): Promise<UtilizadorDto> {
    return this.callProcess<UtilizadorDto>(
      `/utilizadores/${id}`,
      {
        method: 'PATCH',
        body: JSON.stringify(body ?? {}),
      },
      actorId,
    );
  }

  listarEmpresas(): Promise<EmpresaDto[]> {
    return this.callProcess<EmpresaDto[]>('/empresas');
  }

  criarEmpresa(body: Partial<EmpresaCreateDto>): Promise<EmpresaDto> {
    return this.callProcess<EmpresaDto>('/empresas', {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
    });
  }

  listarAuditoria(limit?: string): Promise<AuditoriaDto[]> {
    const qs = limit !== undefined ? `?limit=${encodeURIComponent(limit)}` : '';
    return this.callProcess<AuditoriaDto[]>(`/auditoria${qs}`);
  }
}
