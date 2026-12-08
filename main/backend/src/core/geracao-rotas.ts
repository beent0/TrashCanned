import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { RotaEstado } from '@prisma/client';
import { PedidoOtimizacao, RespostaOtimizacao } from './otimizacao-ors';
import { Coordenadas, dataAcores, distanciaKm } from './rotas-util';
import { DepositoDto } from './system-depositos.controller';
import { RotaCreateDto, RotaDto } from './system-rotas.service';

export interface ContentorElegivel {
  id: string;
  localizacao: Coordenadas;
  nivel_estado: 'AVISO' | 'CRITICO';
}

// What route generation needs from monitorizacao and the System APIs.
export abstract class ClienteRotas {
  abstract contentoresElegiveis(): Promise<ContentorElegivel[]>;
  abstract contentoresPendentes(): Promise<string[]>;
  abstract depositos(): Promise<DepositoDto[]>;
  // State of the route already saved for this date and depot, or null.
  abstract estadoRota(
    data: string,
    depositoId: number,
  ): Promise<RotaEstado | null>;
  // null when the optimiser is unavailable (503).
  abstract otimizar(
    pedido: PedidoOtimizacao,
  ): Promise<RespostaOtimizacao | null>;
  abstract gravar(rota: RotaCreateDto): Promise<RotaDto>;
}

export interface RotaGeradaEvento {
  rota_id: number;
  data: string;
  deposito_id: number;
  otimizada: boolean;
  n_paragens: number;
  distancia_estimada_km: number;
  operador_id: number | null;
}

export abstract class PublicadorRotas {
  abstract publicarRotaGerada(evento: RotaGeradaEvento): Promise<void>;
}

export const RELOGIO = Symbol('RELOGIO');

export interface PedidoGeracao {
  data?: string;
  depositoId?: number;
  origem: 'temporizador' | 'manual';
}

export type MotivoSemRota =
  'sem_contentores' | 'sem_deposito' | 'rota_existente';

export type ResultadoGeracao =
  { gerada: true; rota: RotaDto } | { gerada: false; motivo: MotivoSemRota };

// Fallback when ORS is unavailable: greedy nearest bin from the depot (ties by
// lower id), straight-line distance of the whole loop, no duration (UC19).
function vizinhoMaisProximo(
  deposito: Coordenadas,
  contentores: ContentorElegivel[],
): Omit<RotaCreateDto, 'data' | 'deposito_id'> {
  const porVisitar = [...contentores].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  const ordem: ContentorElegivel[] = [];
  let posicao = deposito;
  let distancia = 0;
  while (porVisitar.length > 0) {
    let melhor = 0;
    for (let i = 1; i < porVisitar.length; i++) {
      if (
        distanciaKm(posicao, porVisitar[i].localizacao) <
        distanciaKm(posicao, porVisitar[melhor].localizacao)
      ) {
        melhor = i;
      }
    }
    const [proximo] = porVisitar.splice(melhor, 1);
    distancia += distanciaKm(posicao, proximo.localizacao);
    posicao = proximo.localizacao;
    ordem.push(proximo);
  }
  distancia += distanciaKm(posicao, deposito);
  return {
    otimizada: false,
    distancia_estimada_km: Math.round(distancia * 100) / 100,
    duracao_estimada_min: null,
    paragens: ordem.map((c, i) => ({ contentor_id: c.id, ordem: i + 1 })),
  };
}

// UC19: one route per call, for one date and depot.
@Injectable()
export class GeracaoRotas {
  private readonly logger = new Logger(GeracaoRotas.name);

  constructor(
    private readonly cliente: ClienteRotas,
    private readonly publicador: PublicadorRotas,
    @Inject(RELOGIO) private readonly agora: () => Date,
  ) {}

  async gerar(pedido: PedidoGeracao): Promise<ResultadoGeracao> {
    const data = pedido.data ?? dataAcores(this.agora());
    const deposito = await this.escolherDeposito(pedido.depositoId);
    if (!deposito) return this.semRota('sem_deposito', pedido, data);

    // The job never touches a day that already has a route. A manual request
    // replaces a GERADA route and gets 409 once it is approved or further,
    // checked before the bins (an approved route's bins are pending).
    const estado = await this.cliente.estadoRota(data, deposito.id);
    if (estado && pedido.origem === 'temporizador') {
      return this.semRota('rota_existente', pedido, data);
    }
    if (estado && estado !== RotaEstado.GERADA) {
      throw new ConflictException(
        `A rota de ${data} já está ${estado} e não pode ser substituída.`,
      );
    }

    const [elegiveis, pendentes] = await Promise.all([
      this.cliente.contentoresElegiveis(),
      this.cliente.contentoresPendentes(),
    ]);
    const contentores = elegiveis.filter((c) => !pendentes.includes(c.id));
    if (contentores.length === 0) {
      return this.semRota('sem_contentores', pedido, data);
    }

    const otimizada = await this.cliente.otimizar({
      ponto_partida: deposito.localizacao,
      contentores: contentores.map((c) => ({
        contentor_id: c.id,
        localizacao: c.localizacao,
        prioridade: c.nivel_estado === 'CRITICO' ? 100 : 0,
      })),
    });
    let rota: RotaDto;
    try {
      rota = await this.cliente.gravar({
        data,
        deposito_id: deposito.id,
        substituir: pedido.origem === 'manual',
        ...(otimizada
          ? {
              otimizada: true,
              distancia_estimada_km: otimizada.distancia_total_km,
              duracao_estimada_min: otimizada.duracao_total_min,
              paragens: otimizada.sequencia_paragens,
            }
          : vizinhoMaisProximo(deposito.localizacao, contentores)),
      });
    } catch (erro) {
      // A route saved meanwhile (e.g. by hand while ORS answered): the job leaves it.
      if (
        pedido.origem === 'temporizador' &&
        erro instanceof ConflictException
      ) {
        return this.semRota('rota_existente', pedido, data);
      }
      throw erro;
    }

    // The route is committed: a failed announcement is logged, not reported as
    // a failed generation (a retry would replace the route with a new id).
    try {
      await this.publicador.publicarRotaGerada({
        rota_id: rota.id,
        data: rota.data,
        deposito_id: rota.deposito_id,
        otimizada: rota.otimizada,
        n_paragens: rota.paragens.length,
        distancia_estimada_km: rota.distancia_estimada_km,
        operador_id: rota.operador_id,
      });
    } catch (erro) {
      this.logger.error(
        JSON.stringify({
          evento: 'erro_publicacao_rota_gerada',
          rota_id: rota.id,
          erro: erro instanceof Error ? erro.message : String(erro),
        }),
      );
    }
    this.logger.log(
      JSON.stringify({
        evento: 'rota_gerada',
        origem: pedido.origem,
        rota_id: rota.id,
        data: rota.data,
        otimizada: rota.otimizada,
        n_paragens: rota.paragens.length,
      }),
    );
    return { gerada: true, rota };
  }

  private async escolherDeposito(
    depositoId?: number,
  ): Promise<DepositoDto | undefined> {
    const depositos = await this.cliente.depositos();
    if (depositoId !== undefined) {
      return depositos.find((d) => d.id === depositoId);
    }
    return depositos.reduce<DepositoDto | undefined>(
      (menor, d) => (!menor || d.id < menor.id ? d : menor),
      undefined,
    );
  }

  private semRota(
    motivo: MotivoSemRota,
    pedido: PedidoGeracao,
    data: string,
  ): ResultadoGeracao {
    this.logger.log(
      JSON.stringify({
        evento: 'rota_nao_gerada',
        origem: pedido.origem,
        data,
        motivo,
      }),
    );
    return { gerada: false, motivo };
  }
}
