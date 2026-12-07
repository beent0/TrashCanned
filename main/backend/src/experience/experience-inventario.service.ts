import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { getInternalServiceToken } from '../auth/auth.types';
import type {
  ContentorCreateDto,
  ContentorDependenciasDto,
  ContentorDto,
  ContentorPatchDto,
  NivelEstado,
  PaginaDto,
  SensorCreateDto,
  SensorDto,
  SensorPatchDto,
} from '../core/inventario.types';

interface ErrorPayload {
  message?: string | string[];
}

interface MonitorizacaoContentorItem {
  id: string;
  nivel_atual: number;
  nivel_estado: NivelEstado;
  sensor_id: string | null;
  ultima_comunicacao?: string | null;
}

const ESTADOS_NIVEL = new Set<NivelEstado>(['NORMAL', 'AVISO', 'CRITICO']);

@Injectable()
export class ExperienceInventarioService {
  private getCoreUrl(): string {
    return process.env.CORE_URL ?? 'http://localhost:3000';
  }

  private getMonitorizacaoUrl(): string {
    return process.env.MONITORIZACAO_URL ?? 'http://localhost:3000';
  }

  private async callService<T>(
    baseUrl: string,
    path: string,
    serviceName: string,
    init?: RequestInit,
  ): Promise<T> {
    let resposta: Response;
    try {
      resposta = await fetch(`${baseUrl}/api/v1${path}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getInternalServiceToken()}`,
          ...(init?.headers ?? {}),
        },
      });
    } catch {
      throw new BadGatewayException(`Serviço ${serviceName} indisponível.`);
    }

    if (resposta.status === 204) {
      return undefined as T;
    }

    const dados = (await resposta.json().catch(() => ({}))) as T | ErrorPayload;

    if (!resposta.ok) {
      const message =
        typeof dados === 'object' &&
        dados !== null &&
        'message' in dados &&
        dados.message
          ? dados.message
          : `Erro ao comunicar com ${serviceName}.`;
      throw new HttpException(message, resposta.status);
    }

    return dados as T;
  }

  private async obterMapaMonitorizacao(
    zona?: string,
  ): Promise<Map<string, MonitorizacaoContentorItem>> {
    const params = new URLSearchParams();
    if (zona !== undefined && zona.trim() !== '') {
      params.set('zona', zona.trim());
    }
    const qs = params.toString();

    try {
      const lista = await this.callService<MonitorizacaoContentorItem[]>(
        this.getMonitorizacaoUrl(),
        `/process/monitorizacao/contentores${qs ? `?${qs}` : ''}`,
        'monitorizacao',
      );
      return new Map(lista.map((item) => [item.id, item]));
    } catch {
      return new Map();
    }
  }

  private enriquecerContentor(
    contentor: ContentorDto,
    estadoMon?: MonitorizacaoContentorItem,
  ): ContentorDto {
    const nivelAtual = estadoMon ? estadoMon.nivel_atual : 0;
    const nivelEstado: NivelEstado = estadoMon
      ? estadoMon.nivel_estado
      : nivelAtual >= contentor.limiar_critico
        ? 'CRITICO'
        : nivelAtual >= contentor.limiar_aviso
          ? 'AVISO'
          : 'NORMAL';

    return {
      ...contentor,
      nivel_atual: nivelAtual,
      nivel_estado: nivelEstado,
    };
  }

  // =========================================================================
  // CONTENTORES
  // =========================================================================

  async listarContentores(filtros: {
    zona?: string;
    estado?: string;
    page?: string;
    limit?: string;
  }): Promise<PaginaDto<ContentorDto>> {
    const estadoFiltro =
      filtros.estado !== undefined && filtros.estado.trim() !== ''
        ? (filtros.estado.trim().toUpperCase() as NivelEstado)
        : undefined;

    if (estadoFiltro && !ESTADOS_NIVEL.has(estadoFiltro)) {
      throw new BadRequestException('Parâmetro estado inválido.');
    }

    if (!estadoFiltro) {
      const params = new URLSearchParams();
      if (filtros.zona !== undefined) params.set('zona', filtros.zona);
      if (filtros.page !== undefined) params.set('page', filtros.page);
      if (filtros.limit !== undefined) params.set('limit', filtros.limit);
      const qs = params.toString();

      const [pagina, mapaMon] = await Promise.all([
        this.callService<PaginaDto<ContentorDto>>(
          this.getCoreUrl(),
          `/process/contentores${qs ? `?${qs}` : ''}`,
          'core',
        ),
        this.obterMapaMonitorizacao(filtros.zona),
      ]);

      return {
        ...pagina,
        items: pagina.items.map((c) =>
          this.enriquecerContentor(c, mapaMon.get(c.id)),
        ),
      };
    }

    const page = filtros.page === undefined ? 1 : Number(filtros.page);
    const limit = filtros.limit === undefined ? 20 : Number(filtros.limit);
    if (!Number.isInteger(page) || page < 1) {
      throw new BadRequestException('Parâmetro page inválido.');
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new BadRequestException('Parâmetro limit inválido (1..100).');
    }

    const [todosCore, mapaMon] = await Promise.all([
      this.carregarTodosContentoresCore(filtros.zona),
      this.obterMapaMonitorizacao(filtros.zona),
    ]);

    const filtrados = todosCore
      .map((c) => this.enriquecerContentor(c, mapaMon.get(c.id)))
      .filter((c) => c.nivel_estado === estadoFiltro);

    const start = (page - 1) * limit;
    return {
      items: filtrados.slice(start, start + limit),
      page,
      limit,
      total: filtrados.length,
    };
  }

  private async carregarTodosContentoresCore(
    zona?: string,
  ): Promise<ContentorDto[]> {
    const acumulado: ContentorDto[] = [];
    let page = 1;
    let total = Infinity;

    while (acumulado.length < total) {
      const params = new URLSearchParams({
        page: String(page),
        limit: '100',
      });
      if (zona !== undefined) params.set('zona', zona);

      const res = await this.callService<PaginaDto<ContentorDto>>(
        this.getCoreUrl(),
        `/process/contentores?${params.toString()}`,
        'core',
      );
      acumulado.push(...res.items);
      total = res.total;
      if (res.items.length === 0) break;
      page += 1;
    }

    return acumulado;
  }

  async obterContentor(id: string): Promise<ContentorDto> {
    const [contentor, mapaMon] = await Promise.all([
      this.callService<ContentorDto>(
        this.getCoreUrl(),
        `/process/contentores/${encodeURIComponent(id)}`,
        'core',
      ),
      this.obterMapaMonitorizacao(),
    ]);

    return this.enriquecerContentor(contentor, mapaMon.get(contentor.id));
  }

  async criarContentor(
    body: Partial<ContentorCreateDto>,
  ): Promise<ContentorDto> {
    const criado = await this.callService<ContentorDto>(
      this.getCoreUrl(),
      '/process/contentores',
      'core',
      {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      },
    );
    return this.enriquecerContentor(criado);
  }

  async atualizarContentor(
    id: string,
    body: Partial<ContentorPatchDto>,
  ): Promise<ContentorDto> {
    const [atualizado, mapaMon] = await Promise.all([
      this.callService<ContentorDto>(
        this.getCoreUrl(),
        `/process/contentores/${encodeURIComponent(id)}`,
        'core',
        {
          method: 'PATCH',
          body: JSON.stringify(body ?? {}),
        },
      ),
      this.obterMapaMonitorizacao(),
    ]);
    return this.enriquecerContentor(atualizado, mapaMon.get(atualizado.id));
  }

  obterDependenciasContentor(id: string): Promise<ContentorDependenciasDto> {
    return this.callService<ContentorDependenciasDto>(
      this.getCoreUrl(),
      `/process/contentores/${encodeURIComponent(id)}/dependencias`,
      'core',
    );
  }

  removerContentor(id: string): Promise<void> {
    return this.callService<void>(
      this.getCoreUrl(),
      `/process/contentores/${encodeURIComponent(id)}`,
      'core',
      { method: 'DELETE' },
    );
  }

  async listarLeiturasContentor(
    contentorId: string,
    filtros: { page?: string; limit?: string },
  ): Promise<unknown> {
    await this.callService<ContentorDto>(
      this.getCoreUrl(),
      `/process/contentores/${encodeURIComponent(contentorId)}`,
      'core',
    );

    const params = new URLSearchParams({ contentor_id: contentorId });
    if (filtros.page !== undefined) params.set('page', filtros.page);
    if (filtros.limit !== undefined) params.set('limit', filtros.limit);

    return this.callService<unknown>(
      this.getMonitorizacaoUrl(),
      `/process/monitorizacao/leituras?${params.toString()}`,
      'monitorizacao',
    );
  }

  // =========================================================================
  // SENSORES
  // =========================================================================

  listarSensores(filtros: {
    estado?: string;
    page?: string;
    limit?: string;
  }): Promise<PaginaDto<SensorDto>> {
    const params = new URLSearchParams();
    if (filtros.estado !== undefined) params.set('estado', filtros.estado);
    if (filtros.page !== undefined) params.set('page', filtros.page);
    if (filtros.limit !== undefined) params.set('limit', filtros.limit);
    const qs = params.toString();

    return this.callService<PaginaDto<SensorDto>>(
      this.getCoreUrl(),
      `/process/sensores${qs ? `?${qs}` : ''}`,
      'core',
    );
  }

  obterSensor(id: string): Promise<SensorDto> {
    return this.callService<SensorDto>(
      this.getCoreUrl(),
      `/process/sensores/${encodeURIComponent(id)}`,
      'core',
    );
  }

  criarSensor(body: Partial<SensorCreateDto>): Promise<SensorDto> {
    return this.callService<SensorDto>(
      this.getCoreUrl(),
      '/process/sensores',
      'core',
      {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      },
    );
  }

  atualizarSensor(
    id: string,
    body: Partial<SensorPatchDto>,
  ): Promise<SensorDto> {
    return this.callService<SensorDto>(
      this.getCoreUrl(),
      `/process/sensores/${encodeURIComponent(id)}`,
      'core',
      {
        method: 'PATCH',
        body: JSON.stringify(body ?? {}),
      },
    );
  }

  removerSensor(id: string): Promise<void> {
    return this.callService<void>(
      this.getCoreUrl(),
      `/process/sensores/${encodeURIComponent(id)}`,
      'core',
      { method: 'DELETE' },
    );
  }
}
