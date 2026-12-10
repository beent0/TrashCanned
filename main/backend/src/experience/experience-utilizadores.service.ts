import { Injectable } from '@nestjs/common';
import { UtilizadorDto } from '../auth/auth.types';
import { PaginaDto } from '../core/inventario.types';
import {
  AuditoriaDto,
  EmpresaCreateDto,
  EmpresaDto,
  UtilizadorCreateDto,
  UtilizadorPatchDto,
} from '../core/utilizadores.types';
import { chamarServicoInterno, urlCore } from '../servicos-internos';

type PaginaUtilizadores = PaginaDto<UtilizadorDto>;

@Injectable()
export class ExperienceUtilizadoresService {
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

    return chamarServicoInterno<PaginaUtilizadores>(
      urlCore(),
      `/process/utilizadores${qs ? `?${qs}` : ''}`,
    );
  }

  criarUtilizador(
    body: Partial<UtilizadorCreateDto>,
    actorId?: number,
  ): Promise<UtilizadorDto> {
    return chamarServicoInterno<UtilizadorDto>(
      urlCore(),
      '/process/utilizadores',
      {
        method: 'POST',
        body: body ?? {},
        headers:
          actorId !== undefined ? { 'x-actor-id': String(actorId) } : undefined,
      },
    );
  }

  atualizarUtilizador(
    id: number,
    body: Partial<UtilizadorPatchDto>,
    actorId?: number,
  ): Promise<UtilizadorDto> {
    return chamarServicoInterno<UtilizadorDto>(
      urlCore(),
      `/process/utilizadores/${id}`,
      {
        method: 'PATCH',
        body: body ?? {},
        headers:
          actorId !== undefined ? { 'x-actor-id': String(actorId) } : undefined,
      },
    );
  }

  listarEmpresas(): Promise<EmpresaDto[]> {
    return chamarServicoInterno<EmpresaDto[]>(urlCore(), '/process/empresas');
  }

  criarEmpresa(body: Partial<EmpresaCreateDto>): Promise<EmpresaDto> {
    return chamarServicoInterno<EmpresaDto>(urlCore(), '/process/empresas', {
      method: 'POST',
      body: body ?? {},
    });
  }

  listarAuditoria(limit?: string): Promise<AuditoriaDto[]> {
    const qs = limit !== undefined ? `?limit=${encodeURIComponent(limit)}` : '';
    return chamarServicoInterno<AuditoriaDto[]>(
      urlCore(),
      `/process/auditoria${qs}`,
    );
  }
}
