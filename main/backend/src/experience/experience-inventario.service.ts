import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { getInternalServiceToken } from '../auth/auth.types';
import type {
  CalibracaoCreateDto,
  CalibracaoDto,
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

    const lista = await this.callService<MonitorizacaoContentorItem[]>(
      this.getMonitorizacaoUrl(),
      `/process/monitorizacao/contentores${qs ? `?${qs}` : ''}`,
      'monitorizacao',
    );
    return new Map(lista.map((item) => [item.id, item]));
  }

  private enriquecerContentor(
    contentor: ContentorDto,
    estadoMon?: MonitorizacaoContentorItem,
  ): ContentorDto {
    if (!estadoMon) {
      return { ...contentor };
    }

    return {
      ...contentor,
      nivel_atual: estadoMon.nivel_atual,
      nivel_estado: estadoMon.nivel_estado,
    };
  }

  private validarQueryString(
    valor: unknown,
    campo: string,
  ): string | undefined {
    if (valor === undefined) {
      return undefined;
    }
    if (typeof valor !== 'string') {
      throw new BadRequestException(`Parâmetro ${campo} inválido.`);
    }
    return valor;
  }

  private parsePaginacao(
    rawPage: unknown,
    rawLimit: unknown,
  ): { page?: number; limit?: number } {
    const pageStr = this.validarQueryString(rawPage, 'page');
    const limitStr = this.validarQueryString(rawLimit, 'limit');

    let page: number | undefined;
    if (pageStr !== undefined) {
      if (!/^\d+$/.test(pageStr)) {
        throw new BadRequestException('Parâmetro page inválido.');
      }
      page = Number(pageStr);
      if (!Number.isInteger(page) || page < 1) {
        throw new BadRequestException('Parâmetro page inválido.');
      }
    }

    let limit: number | undefined;
    if (limitStr !== undefined) {
      if (!/^\d+$/.test(limitStr)) {
        throw new BadRequestException('Parâmetro limit inválido (1..100).');
      }
      limit = Number(limitStr);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new BadRequestException('Parâmetro limit inválido (1..100).');
      }
    }

    return { page, limit };
  }

  private parseEstadosFiltro(rawEstado: unknown): Set<NivelEstado> | undefined {
    const estadoStr = this.validarQueryString(rawEstado, 'estado');
    if (estadoStr === undefined || estadoStr.trim() === '') {
      return undefined;
    }

    const partes = estadoStr
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);

    if (partes.length === 0) {
      return undefined;
    }

    for (const parte of partes) {
      if (!ESTADOS_NIVEL.has(parte as NivelEstado)) {
        throw new BadRequestException(`Parâmetro estado inválido: ${parte}.`);
      }
    }

    return new Set(partes as NivelEstado[]);
  }

  async listarContentores(filtros: {
    zona?: unknown;
    estado?: unknown;
    page?: unknown;
    limit?: unknown;
  }): Promise<PaginaDto<ContentorDto>> {
    const zona = this.validarQueryString(filtros.zona, 'zona');
    const estadosFiltro = this.parseEstadosFiltro(filtros.estado);
    const { page, limit } = this.parsePaginacao(filtros.page, filtros.limit);

    if (!estadosFiltro) {
      const params = new URLSearchParams();
      if (zona !== undefined) params.set('zona', zona);
      if (page !== undefined) params.set('page', String(page));
      if (limit !== undefined) params.set('limit', String(limit));
      const qs = params.toString();

      const [pagina, mapaMon] = await Promise.all([
        this.callService<PaginaDto<ContentorDto>>(
          this.getCoreUrl(),
          `/process/contentores${qs ? `?${qs}` : ''}`,
          'core',
        ),
        this.obterMapaMonitorizacao(zona),
      ]);

      return {
        ...pagina,
        items: pagina.items.map((c) =>
          this.enriquecerContentor(c, mapaMon.get(c.id)),
        ),
      };
    }

    const pageAtual = page ?? 1;
    const limitAtual = limit ?? 20;

    const [todosCore, mapaMon] = await Promise.all([
      this.carregarTodosContentoresCore(zona),
      this.obterMapaMonitorizacao(zona),
    ]);

    const filtrados = todosCore
      .map((c) => this.enriquecerContentor(c, mapaMon.get(c.id)))
      .filter(
        (c) =>
          c.nivel_estado !== undefined && estadosFiltro.has(c.nivel_estado),
      );

    const start = (pageAtual - 1) * limitAtual;
    return {
      items: filtrados.slice(start, start + limitAtual),
      page: pageAtual,
      limit: limitAtual,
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

  async listarTodosContentores(rawZona?: unknown): Promise<ContentorDto[]> {
    const zona = this.validarQueryString(rawZona, 'zona');
    const [todosCore, mapaMon] = await Promise.all([
      this.carregarTodosContentoresCore(zona),
      this.obterMapaMonitorizacao(zona),
    ]);

    return todosCore.map((c) => this.enriquecerContentor(c, mapaMon.get(c.id)));
  }

  async obterTaxaOcupacaoMedia(): Promise<number> {
    const mapaMon = await this.obterMapaMonitorizacao();
    let soma = 0;
    let contagem = 0;

    for (const item of mapaMon.values()) {
      if (typeof item.nivel_atual === 'number') {
        soma += item.nivel_atual;
        contagem += 1;
      }
    }

    return contagem === 0 ? 0 : Math.round((soma / contagem) * 100) / 100;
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

  listarCalibracoes(id: string): Promise<CalibracaoDto[]> {
    return this.callService<CalibracaoDto[]>(
      this.getCoreUrl(),
      `/process/sensores/${encodeURIComponent(id)}/calibracoes`,
      'core',
    );
  }

  criarCalibracao(
    id: string,
    body: Partial<CalibracaoCreateDto>,
  ): Promise<CalibracaoDto> {
    return this.callService<CalibracaoDto>(
      this.getCoreUrl(),
      `/process/sensores/${encodeURIComponent(id)}/calibracoes`,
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
