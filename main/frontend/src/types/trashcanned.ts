export type PerfilUtilizador = 'ADMIN' | 'SUPERVISOR' | 'OPERADOR' | 'TECNICO';

export interface Contentor {
  id: string;
  zona: string;
  latitude: number;
  longitude: number;
  capacidade_litros: number;
  nivel_enchimento: number;
  limiar_aviso: number;
  limiar_critico: number;
  estado: 'ATIVO' | 'INATIVO' | 'MANUTENCAO';
  sensor_id: string | null;
  ultima_comunicacao: string;
}

export interface Alerta {
  id: string;
  tipo: 'CONTENTOR_QUASE_CHEIO' | 'CONTENTOR_CHEIO' | 'SENSOR_SEM_COMUNICACAO';
  estado: 'ATIVO' | 'RECONHECIDO' | 'RESOLVIDO';
  data: string;
  descricao: string;
  contentor_id: string;
  sensor_id: string | null;
}

export type EstadoRota = 'GERADA' | 'APROVADA' | 'EM_CURSO' | 'CONCLUIDA';

export interface ParagemRota {
  id: number;
  ordem: number;
  contentor_id: string;
  zona: string;
  latitude: number;
  longitude: number;
  nivel_na_geracao: number | null;
  recolhido: boolean;
}

export interface Rota {
  id: string;
  data: string;
  estado: EstadoRota;
  otimizada: boolean; // true = ORS/VROOM, false = fallback por distância (KAN-28)
  distancia_estimada_km: number;
  duracao_estimada_min?: number | null;
  operador_id: string;
  operador_nome: string;
  deposito: { latitude: number; longitude: number };
  paragens: ParagemRota[];
}

export interface OperadorResumo {
  id: number;
  nome: string;
  email?: string;
  empresa?: { id: number; nome: string } | null;
}