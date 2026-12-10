import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { RotaEstado } from '@prisma/client';
import {
  modoTesteRotas,
  RotaDoDia,
  rotaNaoSubstituivel,
} from './gravacao-rotas';
import { PedidoOtimizacao, RespostaOtimizacao } from './otimizacao-ors';
import {
  Coordenadas,
  dataAcores,
  distanciaCircuitoKm,
  distanciaKm,
} from './rotas-util';
import { RELOGIO } from './relogio';
import { DepositoDto, RotaCreateDto, RotaDto } from './rotas.types';

export interface ContentorElegivel {
  id: string;
  localizacao: Coordenadas;
  nivel_estado: 'AVISO' | 'CRITICO';
}

// What route generation needs from monitorizacao and the System APIs.
export abstract class ClienteRotas {
  abstract contentoresElegiveis(): Promise<ContentorElegivel[]>;
  // ignorar: leave out the bins of that day's own route.
  abstract contentoresPendentes(ignorar?: RotaDoDia): Promise<string[]>;
  abstract depositos(): Promise<DepositoDto[]>;
  // null when there is no depot with this id.
  abstract deposito(id: number): Promise<DepositoDto | null>;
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

// rota.gerada carries the full Rota, as REST returns it (decision 20).
export abstract class PublicadorRotas {
  abstract publicarRotaGerada(rota: RotaDto): Promise<void>;
}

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
    posicao = proximo.localizacao;
    ordem.push(proximo);
  }
  return {
    otimizada: false,
    distancia_estimada_km: distanciaCircuitoKm(
      deposito,
      ordem.map((c) => c.localizacao),
    ),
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
    // checked before the bins (an approved route's bins are pending). In test
    // mode it replaces the route in any state and reuses its bins (KAN-111).
    const estado = await this.cliente.estadoRota(data, deposito.id);
    if (estado && pedido.origem === 'temporizador') {
      return this.semRota('rota_existente', pedido, data);
    }
    const modoTeste = modoTesteRotas();
    if (estado && estado !== RotaEstado.GERADA && !modoTeste) {
      throw rotaNaoSubstituivel(data, estado);
    }

    const [elegiveis, pendentes] = await Promise.all([
      this.cliente.contentoresElegiveis(),
      this.cliente.contentoresPendentes(
        modoTeste ? { data, depositoId: deposito.id } : undefined,
      ),
    ]);
    const contentores = elegiveis.filter((c) => !pendentes.includes(c.id));
    if (contentores.length === 0) {
      return this.semRota('sem_contentores', pedido, data);
    }

    // null when ORS is unavailable: the route falls back to nearest neighbour.
    const resultadoOrs = await this.cliente.otimizar({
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
        ...(resultadoOrs
          ? {
              otimizada: true,
              distancia_estimada_km: resultadoOrs.distancia_total_km,
              duracao_estimada_min: resultadoOrs.duracao_total_min,
              paragens: resultadoOrs.sequencia_paragens,
            }
          : vizinhoMaisProximo(deposito.localizacao, contentores)),
      });
    } catch (erro) {
      // Errors from System come back as HttpException with its status.
      const estado = erro instanceof HttpException ? erro.getStatus() : 0;
      if (pedido.origem === 'temporizador') {
        // A route saved meanwhile (e.g. by hand while ORS answered): leave it.
        if (estado === (HttpStatus.CONFLICT as number)) {
          return this.semRota('rota_existente', pedido, data);
        }
        // Every bin became pending between the read and the save.
        if (estado === (HttpStatus.UNPROCESSABLE_ENTITY as number)) {
          return this.semRota('sem_contentores', pedido, data);
        }
      }
      throw erro;
    }

    // The route is committed: a failed announcement is logged, not reported as
    // a failed generation (a retry would replace the route with a new id).
    try {
      await this.publicador.publicarRotaGerada(rota);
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
    if (depositoId !== undefined) {
      return (await this.cliente.deposito(depositoId)) ?? undefined;
    }
    const depositos = await this.cliente.depositos();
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
    const linha = JSON.stringify({
      evento: 'rota_nao_gerada',
      origem: pedido.origem,
      data,
      motivo,
    });
    // No depot means the 06:00 job can never generate: an error, not a skip.
    if (motivo === 'sem_deposito' && pedido.origem === 'temporizador') {
      this.logger.error(linha);
    } else {
      this.logger.log(linha);
    }
    return { gerada: false, motivo };
  }
}
