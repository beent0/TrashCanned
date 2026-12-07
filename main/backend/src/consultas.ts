import { BadRequestException } from '@nestjs/common';

// Validação dos parâmetros de query partilhada pelos endpoints de listagem.

export const NIVEIS_ESTADO = ['NORMAL', 'AVISO', 'CRITICO'] as const;
export type NivelEstado = (typeof NIVEIS_ESTADO)[number];

export function inteiro(
  nome: string,
  valor: string | undefined,
  porOmissao: number,
  max: number,
) {
  if (valor === undefined) return porOmissao;
  const n = Number(valor);
  if (!Number.isInteger(n) || n < 1 || n > max) {
    throw new BadRequestException(
      `${nome} tem de ser um inteiro entre 1 e ${max}`,
    );
  }
  return n;
}

export function lerEstados(valor: string | undefined) {
  if (valor === undefined) return undefined;
  // `?estado=A&estado=B` chega como array; a lista é separada por vírgulas.
  if (typeof valor !== 'string') {
    throw new BadRequestException(
      'estado deve vir uma só vez, como lista separada por vírgulas',
    );
  }
  const estados = valor.split(',').map((e) => e.trim());
  const invalido = estados.find(
    (e) => !NIVEIS_ESTADO.includes(e as NivelEstado),
  );
  if (invalido !== undefined) {
    throw new BadRequestException(
      `estado "${invalido}" inválido; use ${NIVEIS_ESTADO.join(', ')}`,
    );
  }
  return estados as NivelEstado[];
}
