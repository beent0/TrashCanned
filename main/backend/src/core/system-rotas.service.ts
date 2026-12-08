import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, RotaEstado } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { decidirGravacao } from './gravacao-rotas';
import { eDataValida } from './rotas-util';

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

const ESTADOS_ATIVOS = [RotaEstado.APROVADA, RotaEstado.EM_CURSO];

const rotaComParagens = {
  paragens: { orderBy: { ordem: 'asc' }, include: { recolha: true } },
} satisfies Prisma.RotaInclude;

type RotaGravada = Prisma.RotaGetPayload<{ include: typeof rotaComParagens }>;

const paraDto = (r: RotaGravada): RotaDto => ({
  id: r.id,
  data: r.data.toISOString().slice(0, 10),
  estado: r.estado,
  deposito_id: r.depositoId,
  supervisor_id: r.supervisorId,
  operador_id: r.operadorId,
  otimizada: r.otimizada,
  distancia_estimada_km: r.distanciaEstimadaKm.toNumber(),
  duracao_estimada_min: r.duracaoEstimadaMin,
  hora_inicio: r.horaInicio?.toISOString() ?? null,
  hora_fim: r.horaFim?.toISOString() ?? null,
  paragens: r.paragens.map((p) => ({
    id: p.id,
    ordem: p.ordem,
    contentor_id: p.contentorId,
    recolhida: p.recolha !== null,
  })),
});

function validar(body: Partial<RotaCreateDto>): RotaCreateDto {
  const ok =
    eDataValida(body?.data) &&
    Number.isInteger(body.deposito_id) &&
    (body.substituir === undefined || typeof body.substituir === 'boolean') &&
    typeof body.otimizada === 'boolean' &&
    typeof body.distancia_estimada_km === 'number' &&
    body.distancia_estimada_km >= 0 &&
    (body.duracao_estimada_min == null ||
      Number.isInteger(body.duracao_estimada_min)) &&
    Array.isArray(body.paragens) &&
    body.paragens.length > 0 &&
    body.paragens.every(
      (p) => typeof p?.contentor_id === 'string' && Number.isInteger(p.ordem),
    );
  if (!ok) {
    throw new BadRequestException(
      'data (AAAA-MM-DD), deposito_id, otimizada, distancia_estimada_km e paragens[] são obrigatórios.',
    );
  }
  return body as RotaCreateDto;
}

@Injectable()
export class SystemRotasService {
  constructor(private readonly prisma: PrismaService) {}

  // Bins with an uncollected stop on an APROVADA or EM_CURSO route (any date or depot).
  async contentoresPendentes(
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<string[]> {
    const paragens = await tx.paragem.findMany({
      where: { recolha: null, rota: { estado: { in: ESTADOS_ATIVOS } } },
      select: { contentorId: true },
      distinct: ['contentorId'],
    });
    return paragens.map((p) => p.contentorId);
  }

  // Saves a GERADA route with its stops in one transaction (UC19).
  async gravar(body: Partial<RotaCreateDto>): Promise<RotaDto> {
    const pedido = validar(body);
    const data = new Date(`${pedido.data}T00:00:00Z`);
    const ordenadas = [...pedido.paragens]
      .sort((a, b) => a.ordem - b.ordem)
      .map((p) => p.contentor_id);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const existente = await tx.rota.findUnique({
          where: {
            data_depositoId: { data, depositoId: pedido.deposito_id },
          },
          select: { id: true, estado: true },
        });
        const decisao = decidirGravacao({
          existente,
          paragens: ordenadas,
          pendentes: await this.contentoresPendentes(tx),
          substituir: pedido.substituir,
        });

        if (decisao.acao === 'conflito') {
          throw new ConflictException(
            `A rota de ${pedido.data} já está ${decisao.estado} e não pode ser substituída.`,
          );
        }
        if (decisao.acao === 'sem_contentores') {
          throw new UnprocessableEntityException(
            'Nenhum contentor elegível: todos estão numa rota ativa.',
          );
        }
        if (decisao.acao === 'substituir') {
          // Only while still GERADA: a concurrent request may have replaced or
          // approved it since it was read.
          const { count } = await tx.rota.deleteMany({
            where: { id: decisao.rotaId, estado: RotaEstado.GERADA },
          });
          if (count === 0) {
            throw new ConflictException(
              `A rota de ${pedido.data} foi alterada entretanto.`,
            );
          }
        }

        const criada = await tx.rota.create({
          data: {
            data,
            depositoId: pedido.deposito_id,
            estado: RotaEstado.GERADA,
            otimizada: pedido.otimizada,
            distanciaEstimadaKm: pedido.distancia_estimada_km,
            duracaoEstimadaMin: pedido.duracao_estimada_min ?? null,
            paragens: {
              create: decisao.paragens.map((contentorId, i) => ({
                contentorId,
                ordem: i + 1,
              })),
            },
          },
          include: rotaComParagens,
        });
        return paraDto(criada);
      });
    } catch (erro) {
      if (erro instanceof Prisma.PrismaClientKnownRequestError) {
        // Another generation inserted the same day first.
        if (erro.code === 'P2002') {
          throw new ConflictException(
            `Já existe uma rota para ${pedido.data} neste depósito.`,
          );
        }
        // Unknown depot or bin.
        if (erro.code === 'P2003') {
          throw new UnprocessableEntityException(
            'Depósito ou contentor inexistente.',
          );
        }
      }
      throw erro;
    }
  }
}
