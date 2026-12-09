import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { RotaEstado } from '@prisma/client';
import { RELOGIO } from './geracao-rotas';
import {
  Coordenadas,
  dataAcores,
  distanciaKm,
  eDataValida,
} from './rotas-util';
import { DepositoDto, RotaDto } from './rotas.types';

export interface ContentorRota {
  id: string;
  localizacao: Coordenadas;
  sensor_id: string | null;
}

// Body of PATCH /system/rotas/{id} (RotaAtualizacao). System only accepts the
// next lifecycle step and answers 409 when the route moved on meanwhile.
export interface AtualizacaoRota {
  estado: RotaEstado;
  operador_id?: number;
  supervisor_id?: number;
  hora_inicio?: string;
}

export interface SubstituicaoParagens {
  paragens: { contentor_id: string; ordem: number }[];
  distancia_estimada_km: number;
  otimizada: boolean;
  duracao_estimada_min: number | null;
}

export interface NovaRecolha {
  data_hora: string;
  observacoes?: string | null;
  operador_id: number;
}

// openapi_v5 Recolha.
export interface RecolhaDto {
  id: number;
  paragem_id: number;
  operador_id: number;
  data_hora: string;
  observacoes: string | null;
  rota_concluida: boolean;
}

// openapi_v5 RecolhaRegistadaEvento (decision 20: operador_id is required).
export interface RecolhaRegistadaEvento {
  recolha_id: number;
  rota_id: number;
  paragem_id: number;
  operador_id: number;
  contentor_id: string;
  sensor_id: string | null;
  data_hora: string;
}

// What the route lifecycle needs from the System API. Errors from System come
// back as HttpException with its status.
export abstract class ClienteCicloVidaRotas {
  abstract rota(id: number): Promise<RotaDto | null>;
  abstract rotasEmCurso(operadorId: number): Promise<RotaDto[]>;
  abstract contentor(id: string): Promise<ContentorRota | null>;
  abstract deposito(id: number): Promise<DepositoDto | null>;
  abstract contentoresPendentes(): Promise<string[]>;
  abstract atualizarRota(
    id: number,
    alteracao: AtualizacaoRota,
  ): Promise<RotaDto>;
  abstract substituirParagens(
    id: number,
    pedido: SubstituicaoParagens,
  ): Promise<RotaDto>;
  abstract inserirRecolha(
    rotaId: number,
    paragemId: number,
    pedido: NovaRecolha,
  ): Promise<RecolhaDto>;
}

export abstract class PublicadorCicloVidaRotas {
  abstract publicarRotaAtualizada(rota: RotaDto): Promise<void>;
  abstract publicarRecolhaRegistada(
    evento: RecolhaRegistadaEvento,
  ): Promise<void>;
}

const DATA_HORA_ISO =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

// An ISO 8601 date-time with a real calendar day and an offset.
function lerDataHora(valor: unknown): Date {
  const data = typeof valor === 'string' ? new Date(valor) : null;
  if (
    !data ||
    !DATA_HORA_ISO.test(valor as string) ||
    !eDataValida((valor as string).slice(0, 10)) ||
    Number.isNaN(data.getTime())
  ) {
    throw new BadRequestException(
      'data_hora tem de ser uma data-hora ISO 8601 (ex.: 2026-11-19T14:25:00Z).',
    );
  }
  return data;
}

// The stops as sent, sorted by ordem: 1+ stops, each container once.
function lerParagens(
  valor: unknown,
): { contentor_id: string; ordem: number }[] {
  if (!Array.isArray(valor) || valor.length === 0) {
    throw new BadRequestException(
      'paragens tem de ter pelo menos uma paragem.',
    );
  }
  const paragens = valor.map((p: unknown) => {
    const { contentor_id, ordem } = (p ?? {}) as Record<string, unknown>;
    if (
      typeof contentor_id !== 'string' ||
      contentor_id === '' ||
      typeof ordem !== 'number' ||
      !Number.isInteger(ordem) ||
      ordem < 1
    ) {
      throw new BadRequestException(
        'Cada paragem tem de ter contentor_id (texto) e ordem (inteiro ≥ 1).',
      );
    }
    return { contentor_id, ordem };
  });
  const ids = paragens.map((p) => p.contentor_id);
  const repetidos = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  if (repetidos.length > 0) {
    throw new BadRequestException(
      `Contentores repetidos: ${repetidos.join(', ')}.`,
    );
  }
  return paragens.sort((a, b) => a.ordem - b.ordem);
}

// UC10–UC13: approve, adjust, start a route and register pickups (KAN-57).
@Injectable()
export class CicloVidaRotas {
  private readonly logger = new Logger(CicloVidaRotas.name);

  constructor(
    private readonly cliente: ClienteCicloVidaRotas,
    private readonly publicador: PublicadorCicloVidaRotas,
    @Inject(RELOGIO) private readonly agora: () => Date,
  ) {}

  async aprovar(
    rotaId: number,
    pedido: { operadorId: number; supervisorId: number },
  ): Promise<RotaDto> {
    const rota = await this.obterRota(rotaId);
    if (rota.estado !== RotaEstado.GERADA) {
      throw new UnprocessableEntityException(
        `Só uma rota GERADA pode ser aprovada (está ${rota.estado}).`,
      );
    }
    const aprovada = await this.cliente.atualizarRota(rotaId, {
      estado: RotaEstado.APROVADA,
      operador_id: pedido.operadorId,
      supervisor_id: pedido.supervisorId,
    });
    await this.anunciarRota(aprovada);
    return aprovada;
  }

  // UC11: the supervisor's order is kept; the distance is the straight-line
  // loop from the depot until KAN-91 asks ORS for the road distance.
  async ajustar(
    rotaId: number,
    paragens: { contentor_id: string; ordem: number }[],
  ): Promise<RotaDto> {
    const ordenadas = lerParagens(paragens);
    const rota = await this.obterRota(rotaId);
    if (rota.estado !== RotaEstado.GERADA) {
      throw new UnprocessableEntityException(
        `Só uma rota GERADA pode ser ajustada (está ${rota.estado}).`,
      );
    }
    const [deposito, contentores, pendentes] = await Promise.all([
      this.cliente.deposito(rota.deposito_id),
      Promise.all(ordenadas.map((p) => this.cliente.contentor(p.contentor_id))),
      this.cliente.contentoresPendentes(),
    ]);
    const inexistentes = ordenadas
      .filter((_, i) => !contentores[i])
      .map((p) => p.contentor_id);
    if (inexistentes.length > 0) {
      throw new UnprocessableEntityException(
        `Contentores inexistentes: ${inexistentes.join(', ')}.`,
      );
    }
    const ocupados = ordenadas
      .map((p) => p.contentor_id)
      .filter((id) => pendentes.includes(id));
    if (ocupados.length > 0) {
      throw new UnprocessableEntityException(
        `Contentores já numa rota ativa: ${ocupados.join(', ')}.`,
      );
    }
    if (!deposito) {
      throw new UnprocessableEntityException('O depósito da rota não existe.');
    }
    let posicao = deposito.localizacao;
    let distancia = 0;
    for (const contentor of contentores as ContentorRota[]) {
      distancia += distanciaKm(posicao, contentor.localizacao);
      posicao = contentor.localizacao;
    }
    distancia += distanciaKm(posicao, deposito.localizacao);
    const ajustada = await this.cliente.substituirParagens(rotaId, {
      paragens: ordenadas.map((p, i) => ({
        contentor_id: p.contentor_id,
        ordem: i + 1,
      })),
      distancia_estimada_km: Math.round(distancia * 100) / 100,
      otimizada: false,
      duracao_estimada_min: null,
    });
    await this.anunciarRota(ajustada);
    return ajustada;
  }

  async iniciar(
    rotaId: number,
    pedido: { operadorId: number },
  ): Promise<RotaDto> {
    const rota = await this.obterRota(rotaId);
    if (rota.operador_id !== pedido.operadorId) {
      throw new UnprocessableEntityException(
        'Só o operador atribuído pode iniciar a rota.',
      );
    }
    if (rota.estado !== RotaEstado.APROVADA) {
      throw new UnprocessableEntityException(
        `Só uma rota APROVADA pode ser iniciada (está ${rota.estado}).`,
      );
    }
    const agora = this.agora();
    const hoje = dataAcores(agora);
    if (rota.data !== hoje) {
      throw new UnprocessableEntityException(
        `A rota é de ${rota.data}; só pode ser iniciada nesse dia (hoje é ${hoje}).`,
      );
    }
    const emCurso = await this.cliente.rotasEmCurso(pedido.operadorId);
    if (emCurso.length > 0) {
      throw new UnprocessableEntityException(
        `O operador já tem a rota ${emCurso[0].id} em curso.`,
      );
    }
    const iniciada = await this.cliente.atualizarRota(rotaId, {
      estado: RotaEstado.EM_CURSO,
      hora_inicio: agora.toISOString(),
    });
    await this.anunciarRota(iniciada);
    return iniciada;
  }

  async registarRecolha(
    rotaId: number,
    paragemId: number,
    pedido: {
      operadorId: number;
      dataHora: string;
      observacoes?: string | null;
    },
  ): Promise<RecolhaDto> {
    const dataHora = lerDataHora(pedido.dataHora);
    if (dataHora.getTime() > this.agora().getTime()) {
      throw new BadRequestException('data_hora não pode estar no futuro.');
    }
    const rota = await this.obterRota(rotaId);
    if (rota.operador_id !== pedido.operadorId) {
      throw new UnprocessableEntityException(
        'Só o operador atribuído pode registar recolhas nesta rota.',
      );
    }
    if (rota.estado !== RotaEstado.EM_CURSO) {
      throw new UnprocessableEntityException(
        `Só se registam recolhas numa rota EM_CURSO (está ${rota.estado}).`,
      );
    }
    const paragem = rota.paragens.find((p) => p.id === paragemId);
    if (!paragem)
      throw new NotFoundException('Paragem inexistente nesta rota.');
    if (paragem.recolhida) {
      throw new ConflictException('Esta paragem já foi recolhida.');
    }
    if (rota.hora_inicio && dataHora < new Date(rota.hora_inicio)) {
      throw new UnprocessableEntityException(
        'data_hora não pode ser anterior ao início da rota.',
      );
    }
    const recolha = await this.cliente.inserirRecolha(rotaId, paragemId, {
      data_hora: pedido.dataHora,
      observacoes: pedido.observacoes ?? null,
      operador_id: pedido.operadorId,
    });
    // The pickup is committed: from here on nothing fails the request.
    await this.anunciar(
      'recolha_registada',
      { rota_id: rotaId, recolha_id: recolha.id },
      async () => {
        const contentor = await this.cliente.contentor(paragem.contentor_id);
        await this.publicador.publicarRecolhaRegistada({
          recolha_id: recolha.id,
          rota_id: rotaId,
          paragem_id: paragemId,
          operador_id: pedido.operadorId,
          contentor_id: paragem.contentor_id,
          sensor_id: contentor?.sensor_id ?? null,
          data_hora: recolha.data_hora,
        });
      },
    );
    if (recolha.rota_concluida) {
      await this.anunciar('rota_atualizada', { rota_id: rotaId }, async () => {
        const concluida = await this.obterRota(rotaId);
        await this.publicador.publicarRotaAtualizada(concluida);
      });
    }
    return recolha;
  }

  private async obterRota(id: number): Promise<RotaDto> {
    const rota = await this.cliente.rota(id);
    if (!rota) throw new NotFoundException('Rota inexistente.');
    return rota;
  }

  private anunciarRota(rota: RotaDto): Promise<void> {
    return this.anunciar('rota_atualizada', { rota_id: rota.id }, () =>
      this.publicador.publicarRotaAtualizada(rota),
    );
  }

  // The change is committed: a failed announcement is logged, not reported as
  // a failed request (decision 25).
  private async anunciar(
    evento: string,
    contexto: Record<string, number>,
    publicar: () => Promise<void>,
  ): Promise<void> {
    try {
      await publicar();
    } catch (erro) {
      this.logger.error(
        JSON.stringify({
          evento: `erro_publicacao_${evento}`,
          ...contexto,
          erro: erro instanceof Error ? erro.message : String(erro),
        }),
      );
    }
  }
}
