import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, Role, RotaEstado } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RELOGIO } from './geracao-rotas';
import { decidirGravacao, rotaNaoSubstituivel } from './gravacao-rotas';
import { dataAcores, diaUtc, eDataValida } from './rotas-util';
import {
  PaginaRotasDto,
  RecolhaInseridaDto,
  RotaCreateDto,
  RotaDto,
} from './rotas.types';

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

// Body of PATCH /system/rotas/{id}: the next lifecycle step only (KAN-57).
export type AtualizacaoRotaPedido =
  | {
      estado: typeof RotaEstado.APROVADA;
      operador_id: number;
      supervisor_id: number;
    }
  | { estado: typeof RotaEstado.EM_CURSO; hora_inicio: string };

function validarAtualizacao(body: unknown): AtualizacaoRotaPedido {
  const b = (body ?? {}) as Record<string, unknown>;
  if (
    b.estado === RotaEstado.APROVADA &&
    Number.isInteger(b.operador_id) &&
    Number.isInteger(b.supervisor_id)
  ) {
    return b as AtualizacaoRotaPedido;
  }
  if (
    b.estado === RotaEstado.EM_CURSO &&
    typeof b.hora_inicio === 'string' &&
    !Number.isNaN(new Date(b.hora_inicio).getTime())
  ) {
    return b as AtualizacaoRotaPedido;
  }
  throw new BadRequestException(
    'estado APROVADA exige operador_id e supervisor_id; EM_CURSO exige hora_inicio.',
  );
}

// Body of PUT /system/rotas/{id}/paragens (UC11, KAN-57).
export interface SubstituicaoParagensPedido {
  paragens: { contentor_id: string; ordem: number }[];
  distancia_estimada_km: number;
  otimizada: boolean;
  duracao_estimada_min?: number | null;
}

function validarSubstituicao(body: unknown): SubstituicaoParagensPedido {
  const b = (body ?? {}) as Partial<SubstituicaoParagensPedido>;
  const ok =
    Array.isArray(b.paragens) &&
    b.paragens.length > 0 &&
    b.paragens.every(
      (p) => typeof p?.contentor_id === 'string' && Number.isInteger(p.ordem),
    ) &&
    typeof b.distancia_estimada_km === 'number' &&
    b.distancia_estimada_km >= 0 &&
    typeof b.otimizada === 'boolean' &&
    (b.duracao_estimada_min == null ||
      Number.isInteger(b.duracao_estimada_min));
  if (!ok) {
    throw new BadRequestException(
      'paragens[], distancia_estimada_km e otimizada são obrigatórios.',
    );
  }
  return b as SubstituicaoParagensPedido;
}

// Body of POST /system/rotas/{id}/paragens/{paragemId}/recolhas.
export interface NovaRecolhaPedido {
  data_hora: string;
  observacoes?: string | null;
  operador_id: number;
}

function validarRecolha(body: unknown): NovaRecolhaPedido & { quando: Date } {
  const b = (body ?? {}) as Record<string, unknown>;
  const quando =
    typeof b.data_hora === 'string' ? new Date(b.data_hora) : undefined;
  if (
    !quando ||
    Number.isNaN(quando.getTime()) ||
    !Number.isInteger(b.operador_id) ||
    (b.observacoes != null && typeof b.observacoes !== 'string')
  ) {
    throw new BadRequestException(
      'data_hora (data-hora) e operador_id (inteiro) são obrigatórios.',
    );
  }
  return { ...(b as unknown as NovaRecolhaPedido), quando };
}

export interface FiltrosListaRotas {
  estado?: RotaEstado;
  operadorId?: number;
  data?: string;
  page: number;
  limit: number;
}

@Injectable()
export class SystemRotasService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(RELOGIO) private readonly agora: () => Date,
  ) {}

  async listar(filtros: FiltrosListaRotas): Promise<PaginaRotasDto> {
    const where: Prisma.RotaWhereInput = {
      ...(filtros.estado && { estado: filtros.estado }),
      ...(filtros.operadorId !== undefined && {
        operadorId: filtros.operadorId,
      }),
      ...(filtros.data && { data: diaUtc(filtros.data) }),
    };

    const [total, registos] = await Promise.all([
      this.prisma.rota.count({ where }),
      this.prisma.rota.findMany({
        where,
        include: rotaComParagens,
        orderBy: [{ data: 'desc' }, { id: 'desc' }],
        skip: (filtros.page - 1) * filtros.limit,
        take: filtros.limit,
      }),
    ]);

    return {
      items: registos.map(paraDto),
      page: filtros.page,
      limit: filtros.limit,
      total,
    };
  }

  async obter(id: number): Promise<RotaDto> {
    const rota = await this.prisma.rota.findUnique({
      where: { id },
      include: rotaComParagens,
    });
    if (!rota) {
      throw new NotFoundException(`Rota ${id} não encontrada.`);
    }
    return paraDto(rota);
  }

  // Bins with an uncollected stop on an EM_CURSO route, or on an APROVADA one
  // from today or later (any depot).
  async contentoresPendentes(
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<string[]> {
    // An APROVADA route can only start on its day (KAN-57): once that day has
    // passed in the Azores, its bins are free for the next route.
    const hoje = diaUtc(dataAcores(this.agora()));
    const paragens = await tx.paragem.findMany({
      where: {
        recolha: null,
        rota: {
          OR: [
            { estado: RotaEstado.EM_CURSO },
            { estado: RotaEstado.APROVADA, data: { gte: hoje } },
          ],
        },
      },
      select: { contentorId: true },
      distinct: ['contentorId'],
    });
    return paragens.map((p) => p.contentorId);
  }

  // Saves a GERADA route with its stops in one transaction (UC19).
  async gravar(body: Partial<RotaCreateDto>): Promise<RotaDto> {
    const pedido = validar(body);
    const data = diaUtc(pedido.data);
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
          throw rotaNaoSubstituivel(pedido.data, decisao.estado);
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
  // Moves a route one lifecycle step, only from the state that step starts
  // from: a route changed meanwhile answers 409 (KAN-57).
  async atualizar(id: number, body: unknown): Promise<RotaDto> {
    const pedido = validarAtualizacao(body);
    return this.prisma.$transaction(async (tx) => {
      if (pedido.estado === RotaEstado.APROVADA) {
        await this.aprovarEm(tx, id, pedido);
      } else {
        await this.iniciarEm(tx, id, new Date(pedido.hora_inicio));
      }
      return this.obterEm(tx, id);
    });
  }

  private async aprovarEm(
    tx: Prisma.TransactionClient,
    id: number,
    pedido: { operador_id: number; supervisor_id: number },
  ): Promise<void> {
    const operador = await tx.utilizador.findUnique({
      where: { id: pedido.operador_id },
      select: { role: true, ativo: true },
    });
    if (!operador?.ativo || operador.role !== Role.OPERADOR) {
      throw new UnprocessableEntityException(
        `O utilizador ${pedido.operador_id} não é um operador ativo.`,
      );
    }
    const { count } = await tx.rota.updateMany({
      where: { id, estado: RotaEstado.GERADA },
      data: {
        estado: RotaEstado.APROVADA,
        operadorId: pedido.operador_id,
        supervisorId: pedido.supervisor_id,
      },
    });
    if (count === 0) throw await this.semTransicao(tx, id);
  }

  // The operator's row is locked first, so two starts by the same operator
  // queue and the second sees the first route EM_CURSO.
  private async iniciarEm(
    tx: Prisma.TransactionClient,
    id: number,
    horaInicio: Date,
  ): Promise<void> {
    const rota = await tx.rota.findUnique({
      where: { id },
      select: { operadorId: true },
    });
    if (!rota) throw new NotFoundException('Rota inexistente.');
    if (rota.operadorId === null) throw await this.semTransicao(tx, id);
    await tx.$queryRaw`SELECT id FROM core.utilizadores WHERE id = ${rota.operadorId} FOR UPDATE`;
    const emCurso = await tx.rota.findFirst({
      where: {
        id: { not: id },
        operadorId: rota.operadorId,
        estado: RotaEstado.EM_CURSO,
      },
      select: { id: true },
    });
    if (emCurso) {
      throw new UnprocessableEntityException(
        `O operador já tem a rota ${emCurso.id} em curso.`,
      );
    }
    const { count } = await tx.rota.updateMany({
      where: { id, estado: RotaEstado.APROVADA },
      data: { estado: RotaEstado.EM_CURSO, horaInicio },
    });
    if (count === 0) throw await this.semTransicao(tx, id);
  }

  // UC11: only while the route is GERADA; the route row is locked so an
  // approval cannot slip in between the check and the new stops.
  async substituirParagens(id: number, body: unknown): Promise<RotaDto> {
    const pedido = validarSubstituicao(body);
    const ordenadas = [...pedido.paragens].sort((a, b) => a.ordem - b.ordem);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const [rota] = await tx.$queryRaw<{ estado: RotaEstado }[]>`
          SELECT estado FROM core.rotas WHERE id = ${id} FOR UPDATE`;
        if (!rota) throw new NotFoundException('Rota inexistente.');
        if (rota.estado !== RotaEstado.GERADA) {
          throw new ConflictException(
            `A rota ${id} já não está GERADA (está ${rota.estado}).`,
          );
        }
        await tx.paragem.deleteMany({ where: { rotaId: id } });
        await tx.rota.update({
          where: { id },
          data: {
            otimizada: pedido.otimizada,
            distanciaEstimadaKm: pedido.distancia_estimada_km,
            duracaoEstimadaMin: pedido.duracao_estimada_min ?? null,
            paragens: {
              create: ordenadas.map((p, i) => ({
                contentorId: p.contentor_id,
                ordem: i + 1,
              })),
            },
          },
        });
        return this.obterEm(tx, id);
      });
    } catch (erro) {
      if (
        erro instanceof Prisma.PrismaClientKnownRequestError &&
        erro.code === 'P2003'
      ) {
        throw new UnprocessableEntityException('Contentor inexistente.');
      }
      throw erro;
    }
  }

  // UC13 in one transaction: the route row is locked first, so the last two
  // pickups queue and the second one sees the first and finishes the route.
  async inserirRecolha(
    rotaId: number,
    paragemId: number,
    body: unknown,
  ): Promise<RecolhaInseridaDto> {
    const pedido = validarRecolha(body);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const [rota] = await tx.$queryRaw<{ estado: RotaEstado }[]>`
          SELECT estado FROM core.rotas WHERE id = ${rotaId} FOR UPDATE`;
        if (!rota) throw new NotFoundException('Rota inexistente.');
        const paragem = await tx.paragem.findFirst({
          where: { id: paragemId, rotaId },
          select: {
            contentorId: true,
            contentor: { select: { sensor: { select: { id: true } } } },
          },
        });
        if (!paragem) {
          throw new NotFoundException('Paragem inexistente nesta rota.');
        }
        if (rota.estado !== RotaEstado.EM_CURSO) {
          throw new ConflictException(
            `A rota ${rotaId} não está em curso (está ${rota.estado}).`,
          );
        }
        const recolha = await tx.recolha.create({
          data: {
            paragemId,
            operadorId: pedido.operador_id,
            dataHora: pedido.quando,
            observacoes: pedido.observacoes ?? null,
          },
        });
        await tx.contentor.update({
          where: { id: paragem.contentorId },
          data: { ultimaRecolha: pedido.quando },
        });
        const porRecolher = await tx.paragem.count({
          where: { rotaId, recolha: null },
        });
        if (porRecolher === 0) {
          await tx.rota.update({
            where: { id: rotaId },
            data: { estado: RotaEstado.CONCLUIDA, horaFim: pedido.quando },
          });
        }
        return {
          id: recolha.id,
          paragem_id: recolha.paragemId,
          operador_id: recolha.operadorId,
          data_hora: recolha.dataHora.toISOString(),
          observacoes: recolha.observacoes,
          rota_concluida: porRecolher === 0,
          sensor_id: paragem.contentor.sensor?.id ?? null,
        };
      });
    } catch (erro) {
      // The stop already has a pickup (recolhas.paragem_id is unique).
      if (
        erro instanceof Prisma.PrismaClientKnownRequestError &&
        erro.code === 'P2002'
      ) {
        throw new ConflictException('Esta paragem já foi recolhida.');
      }
      throw erro;
    }
  }

  private async semTransicao(
    tx: Prisma.TransactionClient,
    id: number,
  ): Promise<ConflictException | NotFoundException> {
    const atual = await tx.rota.findUnique({
      where: { id },
      select: { estado: true },
    });
    return atual
      ? new ConflictException(
          `A rota ${id} foi alterada entretanto (está ${atual.estado}).`,
        )
      : new NotFoundException('Rota inexistente.');
  }

  private async obterEm(
    tx: Prisma.TransactionClient,
    id: number,
  ): Promise<RotaDto> {
    return paraDto(
      await tx.rota.findUniqueOrThrow({
        where: { id },
        include: rotaComParagens,
      }),
    );
  }
}
