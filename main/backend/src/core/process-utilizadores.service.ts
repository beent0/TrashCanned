import { Injectable, Logger, Optional } from '@nestjs/common';
import { UtilizadorDto } from '../auth/auth.types';
import { chamarServicoInterno, urlSystem } from '../servicos-internos';
import { CoreMqttService } from './core-mqtt.service';
import { PaginaDto } from './inventario.types';
import {
  AuditoriaDto,
  EmpresaCreateDto,
  EmpresaDto,
  UtilizadorCreateDto,
  UtilizadorPatchDto,
} from './utilizadores.types';

type PaginaUtilizadores = PaginaDto<UtilizadorDto>;

@Injectable()
export class ProcessUtilizadoresService {
  private readonly logger = new Logger(ProcessUtilizadoresService.name);

  constructor(@Optional() private readonly mqtt?: CoreMqttService) {}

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
      urlSystem(),
      `/system/utilizadores${qs ? `?${qs}` : ''}`,
    );
  }

  criarUtilizador(
    body: Partial<UtilizadorCreateDto>,
    actorId?: string,
  ): Promise<UtilizadorDto> {
    return chamarServicoInterno<UtilizadorDto>(
      urlSystem(),
      '/system/utilizadores',
      {
        method: 'POST',
        body: body ?? {},
        headers: actorId ? { 'x-actor-id': actorId } : undefined,
      },
    );
  }

  async atualizarUtilizador(
    id: number,
    body: Partial<UtilizadorPatchDto>,
    actorId?: string,
  ): Promise<UtilizadorDto> {
    const atualizado = await chamarServicoInterno<UtilizadorDto>(
      urlSystem(),
      `/system/utilizadores/${id}`,
      {
        method: 'PATCH',
        body: body ?? {},
        headers: actorId ? { 'x-actor-id': actorId } : undefined,
      },
    );

    if (body?.ativo !== undefined && this.mqtt) {
      try {
        await this.mqtt.publicarUtilizadorAtualizado({
          utilizador_id: atualizado.id,
          ativo: atualizado.ativo,
        });
      } catch (err) {
        this.logger.error(
          JSON.stringify({
            evento: 'erro_publicacao_utilizador',
            utilizador_id: atualizado.id,
            erro: err instanceof Error ? err.message : String(err),
          }),
        );
      }
    }

    return atualizado;
  }

  obterUtilizador(id: number): Promise<UtilizadorDto> {
    return chamarServicoInterno<UtilizadorDto>(
      urlSystem(),
      `/system/utilizadores/${id}`,
    );
  }

  listarEmpresas(): Promise<EmpresaDto[]> {
    return chamarServicoInterno<EmpresaDto[]>(urlSystem(), '/system/empresas');
  }

  criarEmpresa(body: Partial<EmpresaCreateDto>): Promise<EmpresaDto> {
    return chamarServicoInterno<EmpresaDto>(urlSystem(), '/system/empresas', {
      method: 'POST',
      body: body ?? {},
    });
  }

  listarAuditoria(limit?: string): Promise<AuditoriaDto[]> {
    const qs = limit !== undefined ? `?limit=${encodeURIComponent(limit)}` : '';
    return chamarServicoInterno<AuditoriaDto[]>(
      urlSystem(),
      `/system/auditoria${qs}`,
    );
  }
}
