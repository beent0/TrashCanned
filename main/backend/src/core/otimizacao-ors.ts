import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Coordenadas } from './rotas-util';

export interface PedidoOtimizacao {
  ponto_partida: Coordenadas;
  contentores: {
    contentor_id: string;
    localizacao: Coordenadas;
    prioridade?: number;
  }[];
}

export interface RespostaOtimizacao {
  distancia_total_km: number;
  duracao_total_min: number;
  sequencia_paragens: { contentor_id: string; ordem: number }[];
}

export interface PedidoDirecoes {
  ponto_partida: Coordenadas;
  paragens: Coordenadas[];
}

export interface RespostaDirecoes {
  distancia_total_km: number;
  duracao_total_min: number;
}

// api.openrouteservice.org was shut down in Nov 2026; HeiGIT serves the same VROOM API here.
const URL_ORS = 'https://api.heigit.org/vroom/v0';
const URL_DIRECOES =
  'https://api.heigit.org/openrouteservice/v2/directions/driving-hgv';
const TIMEOUT_MS = 10_000;

interface RespostaVroom {
  unassigned?: unknown[];
  routes?: {
    distance?: number;
    duration?: number;
    steps?: { type?: string; job?: number }[];
  }[];
}

interface RespostaOrsDirecoes {
  routes?: {
    summary?: {
      distance?: number;
      duration?: number;
    };
  }[];
}

// ORS works in [lng, lat]; the API in [lat, lng].
const paraOrs = ([lat, lng]: Coordenadas): [number, number] => [lng, lat];

const indisponivel = (motivo: string) =>
  new ServiceUnavailableException(
    `Serviço de otimização indisponível (${motivo}).`,
  );

// System adapter for OpenRouteService /optimization (VROOM) and /directions.
// Any failure is a 503, so route generation and adjustment have one signal to fall back on.
@Injectable()
export class OtimizacaoOrs {
  async calcular(pedido: PedidoOtimizacao): Promise<RespostaOtimizacao> {
    const chave = process.env.ORS_API_KEY;
    if (!chave) throw indisponivel('ORS_API_KEY não definida');

    const deposito = paraOrs(pedido.ponto_partida);
    const corpo = {
      // One truck, no capacity: priority only matters if a limit is added later.
      vehicles: [
        { id: 1, profile: 'driving-hgv', start: deposito, end: deposito },
      ],
      // VROOM job ids are integers: position in the request, from 1.
      jobs: pedido.contentores.map((c, i) => ({
        id: i + 1,
        location: paraOrs(c.localizacao),
        priority: c.prioridade ?? 0,
      })),
      // Distances are only reported when geometry is requested.
      options: { g: true },
    };

    let resposta: Response;
    try {
      resposta = await fetch(URL_ORS, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: chave },
        body: JSON.stringify(corpo),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw indisponivel('sem resposta do ORS');
    }
    if (!resposta.ok) throw indisponivel(`ORS respondeu ${resposta.status}`);

    const dados = (await resposta
      .json()
      .catch(() => null)) as RespostaVroom | null;
    const rota = dados?.routes?.length === 1 ? dados.routes[0] : undefined;
    const ids = (rota?.steps ?? [])
      .filter((p) => p.type === 'job')
      .map((p) => p.job);
    const contentores = ids.map((id) =>
      typeof id === 'number' ? pedido.contentores[id - 1] : undefined,
    );
    if (
      !rota ||
      typeof rota.distance !== 'number' ||
      typeof rota.duration !== 'number' ||
      (dados?.unassigned?.length ?? 0) > 0 ||
      contentores.length !== pedido.contentores.length ||
      contentores.some((c) => c === undefined)
    ) {
      throw indisponivel('resposta do ORS incompleta');
    }

    return {
      distancia_total_km: Math.round(rota.distance / 10) / 100,
      duracao_total_min: Math.round(rota.duration / 60),
      sequencia_paragens: contentores.map((c, i) => ({
        contentor_id: c!.contentor_id,
        ordem: i + 1,
      })),
    };
  }

  async direcoes(pedido: PedidoDirecoes): Promise<RespostaDirecoes> {
    const chave = process.env.ORS_API_KEY;
    if (!chave) throw indisponivel('ORS_API_KEY não definida');

    const deposito = paraOrs(pedido.ponto_partida);
    const corpo = {
      coordinates: [deposito, ...pedido.paragens.map(paraOrs), deposito],
      instructions: false,
      geometry: false,
    };

    let resposta: Response;
    try {
      resposta = await fetch(URL_DIRECOES, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: chave },
        body: JSON.stringify(corpo),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw indisponivel('sem resposta do ORS');
    }
    if (!resposta.ok) throw indisponivel(`ORS respondeu ${resposta.status}`);

    const dados = (await resposta
      .json()
      .catch(() => null)) as RespostaOrsDirecoes | null;
    const summary =
      dados?.routes?.length === 1 ? dados.routes[0]?.summary : undefined;
    if (
      !summary ||
      typeof summary.distance !== 'number' ||
      typeof summary.duration !== 'number'
    ) {
      throw indisponivel('resposta do ORS incompleta');
    }

    return {
      distancia_total_km: Math.round(summary.distance / 10) / 100,
      duracao_total_min: Math.round(summary.duration / 60),
    };
  }
}
