import { RotaEstado } from '@prisma/client';
import { Coordenadas } from './rotas-util';

// Shapes of the route API (openapi_v5: Deposito, RotaCreate, Rota), shared by
// System, Process and Experience (KAN-28).

export interface DepositoDto {
  id: number;
  nome: string;
  localizacao: Coordenadas;
}

export interface RotaCreateDto {
  data: string;
  deposito_id: number;
  // false: create only, 409 if the day already has a route (the job). Default true.
  substituir?: boolean;
  otimizada: boolean;
  distancia_estimada_km: number;
  duracao_estimada_min?: number | null;
  paragens: { contentor_id: string; ordem: number }[];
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
