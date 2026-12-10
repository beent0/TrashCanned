import { BadRequestException, Injectable } from '@nestjs/common';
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
import {
  chamarServicoInterno,
  urlCore,
  urlMonitorizacao,
} from '../servicos-internos';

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
  // Todos os níveis, sem zona: só o core decide que contentores pertencem
  // a uma zona; aqui juntamos por id (KAN-96).
  private async obterMapaMonitorizacao(): Promise<
    Map<string, MonitorizacaoContentorItem>
  > {
    const lista = await chamarServicoInterno<MonitorizacaoContentorItem[]>(
      urlMonitorizacao(),
      '/process/monitorizacao/contentores',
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
        chamarServicoInterno<PaginaDto<ContentorDto>>(
          urlCore(),
          `/process/contentores${qs ? `?${qs}` : ''}`,
        ),
        this.obterMapaMonitorizacao(),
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
      this.obterMapaMonitorizacao(),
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

      const res = await chamarServicoInterno<PaginaDto<ContentorDto>>(
        urlCore(),
        `/process/contentores?${params.toString()}`,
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
      this.obterMapaMonitorizacao(),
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
      chamarServicoInterno<ContentorDto>(
        urlCore(),
        `/process/contentores/${encodeURIComponent(id)}`,
      ),
      this.obterMapaMonitorizacao(),
    ]);

    return this.enriquecerContentor(contentor, mapaMon.get(contentor.id));
  }

  async criarContentor(
    body: Partial<ContentorCreateDto>,
  ): Promise<ContentorDto> {
    const criado = await chamarServicoInterno<ContentorDto>(
      urlCore(),
      '/process/contentores',
      { method: 'POST', body: body ?? {} },
    );
    return this.enriquecerContentor(criado);
  }

  async atualizarContentor(
    id: string,
    body: Partial<ContentorPatchDto>,
  ): Promise<ContentorDto> {
    const [atualizado, mapaMon] = await Promise.all([
      chamarServicoInterno<ContentorDto>(
        urlCore(),
        `/process/contentores/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: body ?? {} },
      ),
      this.obterMapaMonitorizacao(),
    ]);
    return this.enriquecerContentor(atualizado, mapaMon.get(atualizado.id));
  }

  obterDependenciasContentor(id: string): Promise<ContentorDependenciasDto> {
    return chamarServicoInterno<ContentorDependenciasDto>(
      urlCore(),
      `/process/contentores/${encodeURIComponent(id)}/dependencias`,
    );
  }

  removerContentor(id: string): Promise<void> {
    return chamarServicoInterno<void>(
      urlCore(),
      `/process/contentores/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    );
  }

  async listarLeiturasContentor(
    contentorId: string,
    filtros: { page?: string; limit?: string },
  ): Promise<unknown> {
    await chamarServicoInterno<ContentorDto>(
      urlCore(),
      `/process/contentores/${encodeURIComponent(contentorId)}`,
    );

    const params = new URLSearchParams({ contentor_id: contentorId });
    if (filtros.page !== undefined) params.set('page', filtros.page);
    if (filtros.limit !== undefined) params.set('limit', filtros.limit);

    return chamarServicoInterno<unknown>(
      urlMonitorizacao(),
      `/process/monitorizacao/leituras?${params.toString()}`,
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

    return chamarServicoInterno<PaginaDto<SensorDto>>(
      urlCore(),
      `/process/sensores${qs ? `?${qs}` : ''}`,
    );
  }

  obterSensor(id: string): Promise<SensorDto> {
    return chamarServicoInterno<SensorDto>(
      urlCore(),
      `/process/sensores/${encodeURIComponent(id)}`,
    );
  }

  criarSensor(body: Partial<SensorCreateDto>): Promise<SensorDto> {
    return chamarServicoInterno<SensorDto>(urlCore(), '/process/sensores', {
      method: 'POST',
      body: body ?? {},
    });
  }

  listarCalibracoes(id: string): Promise<CalibracaoDto[]> {
    return chamarServicoInterno<CalibracaoDto[]>(
      urlCore(),
      `/process/sensores/${encodeURIComponent(id)}/calibracoes`,
    );
  }

  criarCalibracao(
    id: string,
    body: Partial<CalibracaoCreateDto>,
  ): Promise<CalibracaoDto> {
    return chamarServicoInterno<CalibracaoDto>(
      urlCore(),
      `/process/sensores/${encodeURIComponent(id)}/calibracoes`,
      { method: 'POST', body: body ?? {} },
    );
  }

  atualizarSensor(
    id: string,
    body: Partial<SensorPatchDto>,
  ): Promise<SensorDto> {
    return chamarServicoInterno<SensorDto>(
      urlCore(),
      `/process/sensores/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: body ?? {} },
    );
  }

  removerSensor(id: string): Promise<void> {
    return chamarServicoInterno<void>(
      urlCore(),
      `/process/sensores/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    );
  }
}
