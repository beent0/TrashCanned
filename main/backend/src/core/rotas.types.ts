import { RotaEstado } from '@prisma/client';
import { Coordenadas } from './rotas-util';

// Shapes of the route API (openapi_v5: Deposito, RotaCreate, Rota), shared by
// System, Process and Experience (KAN-28).

export interface DepositoDto {
  id: number;
  nome: string;
  localizacao: Coordenadas;
}

// One stop as requests send it: the container and its place in the route.
export interface ParagemPedidoDto {
  contentor_id: string;
  ordem: number;
}

export interface RotaCreateDto {
  data: string;
  deposito_id: number;
  // false: create only, 409 if the day already has a route (the job). Default true.
  substituir?: boolean;
  otimizada: boolean;
  distancia_estimada_km: number;
  duracao_estimada_min?: number | null;
  paragens: ParagemPedidoDto[];
}

export interface RotaDto {
  id: number;
  data: string;
  estado: RotaEstado;
  deposito_id: number;
  supervisor_id: number | null;
  operador_id: number | null;
  otimizada: boolean;
  distancia_estimada_km: number;
  duracao_estimada_min: number | null;
  hora_inicio: string | null;
  hora_fim: string | null;
  paragens: {
    id: number;
    ordem: number;
    contentor_id: string;
    recolhida: boolean;
  }[];
}

// KAN-110: the route's street path depot → stops → depot, in [lat, lng].
export interface TrajetoDto {
  coordenadas: Coordenadas[];
}

export interface PaginaRotasDto {
  items: RotaDto[];
  page: number;
  limit: number;
  total: number;
}

// openapi_v5 Recolha (KAN-57).
export interface RecolhaDto {
  id: number;
  paragem_id: number;
  operador_id: number;
  data_hora: string;
  observacoes: string | null;
  rota_concluida: boolean;
}

// What System answers to a new pickup: the Recolha plus the sensor attached to
// the container at that moment, read in the same transaction (KAN-57).
export interface RecolhaInseridaDto extends RecolhaDto {
  sensor_id: string | null;
}

// Body of PATCH /system/rotas/{id} (RotaAtualizacao): the next lifecycle step
// only; System answers 409 when the route moved on meanwhile (KAN-57).
export type AtualizacaoRotaDto =
  | {
      estado: typeof RotaEstado.APROVADA;
      operador_id: number;
      supervisor_id: number;
    }
  | { estado: typeof RotaEstado.EM_CURSO; hora_inicio: string };

// Body of PUT /system/rotas/{id}/paragens (UC11).
export interface SubstituicaoParagensDto {
  paragens: ParagemPedidoDto[];
  distancia_estimada_km: number;
  otimizada: boolean;
  duracao_estimada_min?: number | null;
}

// Body of POST /system/rotas/{id}/paragens/{paragemId}/recolhas (UC13).
export interface NovaRecolhaDto {
  data_hora: string;
  observacoes?: string | null;
  operador_id: number;
}
