import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { RotaEstado } from '@prisma/client';
import { RELOGIO } from './geracao-rotas';
import { Coordenadas, dataAcores } from './rotas-util';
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

  private async obterRota(id: number): Promise<RotaDto> {
    const rota = await this.cliente.rota(id);
    if (!rota) throw new NotFoundException('Rota inexistente.');
    return rota;
  }

  // The change is committed: a failed announcement is logged, not reported as
  // a failed request (decision 25).
  private async anunciarRota(rota: RotaDto): Promise<void> {
    try {
      await this.publicador.publicarRotaAtualizada(rota);
    } catch (erro) {
      this.logger.error(
        JSON.stringify({
          evento: 'erro_publicacao_rota_atualizada',
          rota_id: rota.id,
          erro: erro instanceof Error ? erro.message : String(erro),
        }),
      );
    }
  }
}
