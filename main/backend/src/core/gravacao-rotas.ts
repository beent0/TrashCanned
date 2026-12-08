import { ConflictException } from '@nestjs/common';
import { RotaEstado } from '@prisma/client';

export interface SituacaoDia {
  // The route already saved for this date and depot, if any.
  existente: { id: number; estado: RotaEstado } | null;
  // Bin ids in visiting order.
  paragens: string[];
  // Bins with an uncollected stop on an APROVADA or EM_CURSO route.
  pendentes: string[];
  // false: create only, never replace (the 06:00 job). Default true.
  substituir?: boolean;
}

export type DecisaoGravacao =
  | { acao: 'criar'; paragens: string[] }
  | { acao: 'substituir'; rotaId: number; paragens: string[] }
  | { acao: 'conflito'; estado: RotaEstado }
  | { acao: 'sem_contentores' };

// One route per date and depot: only a GERADA route may be replaced (KAN-28).
export function decidirGravacao({
  existente,
  paragens,
  pendentes,
  substituir = true,
}: SituacaoDia): DecisaoGravacao {
  if (existente && (existente.estado !== RotaEstado.GERADA || !substituir)) {
    return { acao: 'conflito', estado: existente.estado };
  }
  const restantes = paragens.filter((id) => !pendentes.includes(id));
  if (restantes.length === 0) return { acao: 'sem_contentores' };
  return existente
    ? { acao: 'substituir', rotaId: existente.id, paragens: restantes }
    : { acao: 'criar', paragens: restantes };
}

export function rotaNaoSubstituivel(
  data: string,
  estado: RotaEstado,
): ConflictException {
  return new ConflictException(
    `A rota de ${data} já está ${estado} e não pode ser substituída.`,
  );
}
