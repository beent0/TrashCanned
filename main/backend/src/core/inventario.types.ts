import { SensorEstado, SensorTipo } from '@prisma/client';

export type NivelEstado = 'NORMAL' | 'AVISO' | 'CRITICO';

export interface PaginaDto<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}

export interface ContentorDto {
  id: string;
  zona: string;
  localizacao: [number, number];
  capacidade_l: number;
  limiar_aviso: number;
  limiar_critico: number;
  ultima_recolha: string | null;
  sensor_id: string | null;
  nivel_atual?: number;
  nivel_estado?: NivelEstado;
}

export interface ContentorCreateDto {
  id: string;
  zona: string;
  localizacao: [number, number];
  capacidade_l: number;
  limiar_aviso?: number;
  limiar_critico?: number;
}

export interface ContentorPatchDto {
  zona?: string;
  localizacao?: [number, number];
  capacidade_l?: number;
  limiar_aviso?: number;
  limiar_critico?: number;
  ultima_recolha?: string | null;
}

export interface ContentorDependenciasDto {
  contentor_id: string;
  sensor_id: string | null;
  rotas_ativas: number[];
  pode_remover: boolean;
}

export interface SensorDto {
  id: string;
  tipo: SensorTipo;
  contentor_id: string | null;
  estado: SensorEstado;
  ultima_comunicacao: string | null;
  ultima_calibracao: string | null;
  associado_em: string | null;
  mqtt_password?: string;
}

export interface SensorCreateDto {
  id: string;
  contentor_id?: string | null;
}

export interface SensorPatchDto {
  contentor_id?: string | null;
  estado?: SensorEstado;
}

export interface CalibracaoInputDto {
  data: string;
  leitura_referencia: number;
  correcao_pp: number;
  observacoes?: string | null;
  novo_estado?: SensorEstado;
}

export interface CalibracaoCreateDto extends CalibracaoInputDto {
  tecnico_id: number;
}

export interface CalibracaoDto {
  id: number;
  sensor_id: string;
  tecnico_id: number;
  tecnico_nome: string;
  data: string;
  leitura_referencia: number;
  correcao_pp: number;
  observacoes: string | null;
  novo_estado: SensorEstado;
}

export interface ContentorAtualizadoEvento {
  op?: 'CRIADO' | 'ALTERADO' | 'REMOVIDO';
  contentor_id: string;
  contentor?: ContentorDto;
  sensor_id?: string | null;
  sensor_associado_em?: string | null;
  correcao_pp?: number;
}
