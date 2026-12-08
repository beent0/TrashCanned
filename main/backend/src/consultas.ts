import { BadRequestException } from '@nestjs/common';
import { RotaEstado } from '@prisma/client';
import { AlertaEstado, AlertaTipo } from './monitorizacao/alertas';

// Validação dos parâmetros de query partilhada pelos endpoints de listagem.
export const NIVEIS_ESTADO = ['NORMAL', 'AVISO', 'CRITICO'] as const;
export type NivelEstado = (typeof NIVEIS_ESTADO)[number];

export const ALERTA_ESTADOS: readonly AlertaEstado[] = [
  'ATIVO',
  'RECONHECIDO',
  'RESOLVIDO',
];

export const ALERTA_TIPOS: readonly AlertaTipo[] = [
  'CONTENTOR_QUASE_CHEIO',
  'CONTENTOR_CHEIO',
  'SENSOR_SEM_COMUNICACAO',
];

export const ROTA_ESTADOS: readonly RotaEstado[] = [
  RotaEstado.GERADA,
  RotaEstado.APROVADA,
  RotaEstado.EM_CURSO,
  RotaEstado.CONCLUIDA,
];

export function inteiro(
  nome: string,
  valor: unknown,
  porOmissao: number,
  max: number,
) {
  if (valor === undefined) return porOmissao;
  if (typeof valor !== 'string' || valor.trim() === '') {
    throw new BadRequestException(
      `${nome} tem de ser um inteiro entre 1 e ${max}`,
    );
  }
  const n = Number(valor);
  if (!Number.isInteger(n) || n < 1 || n > max) {
    throw new BadRequestException(
      `${nome} tem de ser um inteiro entre 1 e ${max}`,
    );
  }
  return n;
}

export function inteiroOpcional(
  nome: string,
  valor: unknown,
): number | undefined {
  if (valor === undefined) return undefined;
  return inteiro(nome, valor, 1, Number.MAX_SAFE_INTEGER);
}

function lerEnumLista<T extends string>(
  nome: string,
  valor: unknown,
  permitidos: readonly T[],
): T[] | undefined {
  if (valor === undefined) return undefined;
  // `?param=A&param=B` chega como array; a lista é separada por vírgulas.
  if (typeof valor !== 'string') {
    throw new BadRequestException(
      `${nome} deve vir uma só vez, como lista separada por vírgulas`,
    );
  }
  const itens = valor.split(',').map((e) => e.trim());
  const invalido = itens.find((e) => !permitidos.includes(e as T));
  if (invalido !== undefined) {
    throw new BadRequestException(
      `${nome} "${invalido}" inválido; use ${permitidos.join(', ')}`,
    );
  }
  return itens as T[];
}

export function lerEstados(valor: unknown) {
  return lerEnumLista('estado', valor, NIVEIS_ESTADO);
}

export function lerEstadosAlerta(valor: unknown) {
  return lerEnumLista('estado', valor, ALERTA_ESTADOS);
}

export function lerTiposAlerta(valor: unknown) {
  return lerEnumLista('tipo', valor, ALERTA_TIPOS);
}

export function lerEstadoRota(valor: unknown): RotaEstado | undefined {
  if (valor === undefined) return undefined;
  if (
    typeof valor !== 'string' ||
    !ROTA_ESTADOS.includes(valor as RotaEstado)
  ) {
    throw new BadRequestException(
      `estado inválido; use ${ROTA_ESTADOS.join(', ')}`,
    );
  }
  return valor as RotaEstado;
}
