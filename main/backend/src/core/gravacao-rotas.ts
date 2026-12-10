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
  // ROTAS_TESTE: a manual request replaces the route in any state (KAN-111).
  modoTeste?: boolean;
}

export type DecisaoGravacao =
  | { acao: 'criar'; paragens: string[] }
  | { acao: 'substituir'; rotaId: number; paragens: string[] }
  | { acao: 'conflito'; estado: RotaEstado }
  | { acao: 'sem_contentores' };

// Test mode for repeated route generation on the same day (KAN-111). Off in
// production: it deletes approved, in-progress and finished routes.
export function modoTesteRotas(): boolean {
  return process.env.ROTAS_TESTE === 'true';
}

// One route per date and depot: only a GERADA route may be replaced (KAN-28).
export function decidirGravacao({
  existente,
  paragens,
  pendentes,
  substituir = true,
  modoTeste = false,
}: SituacaoDia): DecisaoGravacao {
  if (
    existente &&
    (!substituir || (existente.estado !== RotaEstado.GERADA && !modoTeste))
  ) {
    return { acao: 'conflito', estado: existente.estado };
  }
  const restantes = paragens.filter((id) => !pendentes.includes(id));
  if (restantes.length === 0) return { acao: 'sem_contentores' };
  return existente
    ? { acao: 'substituir', rotaId: existente.id, paragens: restantes }
    : { acao: 'criar', paragens: restantes };
}

// The day route whose own bins test mode frees again (KAN-111).
export interface RotaDoDia {
  data: string;
  depositoId: number;
}

const ESTADO_LEGIVEL: Record<RotaEstado, string> = {
  GERADA: 'gerada',
  APROVADA: 'aprovada',
  EM_CURSO: 'em curso',
  CONCLUIDA: 'concluída',
};

// AAAA-MM-DD as DD/MM/AAAA, for messages.
export function diaLegivel(data: string): string {
  return data.split('-').reverse().join('/');
}

export function rotaNaoSubstituivel(
  data: string,
  estado: RotaEstado,
): ConflictException {
  return new ConflictException(
    `A rota de ${diaLegivel(data)} já está ${ESTADO_LEGIVEL[estado]} e não pode ser substituída.`,
  );
}
