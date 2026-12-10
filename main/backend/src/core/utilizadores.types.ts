import { Role } from '@prisma/client';

export interface EmpresaDto {
  id: number;
  nome: string;
}

export interface EmpresaCreateDto {
  nome: string;
}

export interface UtilizadorCreateDto {
  nome: string;
  email: string;
  password: string;
  role: Role;
  empresa_id?: number | null;
  ativo?: boolean;
}

export interface UtilizadorPatchDto {
  nome?: string;
  email?: string;
  password?: string;
  role?: Role;
  empresa_id?: number | null;
  ativo?: boolean;
}

export interface UtilizadorAtualizadoEvento {
  utilizador_id: number;
  ativo: boolean;
}

export interface AuditoriaDto {
  id: string;
  utilizador_id: number;
  utilizador_nome: string;
  acao: string;
  entidade: string;
  entidade_id: string;
  data: string;
}
