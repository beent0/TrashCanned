import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, Role, RotaEstado } from '@prisma/client';
import { isPrismaErrorCode } from '../prisma/erros-prisma';
import { PrismaService } from '../prisma/prisma.service';
import {
  decidirGravacao,
  diaLegivel,
  modoTesteRotas,
  RotaDoDia,
  rotaNaoSubstituivel,
} from './gravacao-rotas';
import { RELOGIO } from './relogio';
import { dataAcores, diaUtc, eDataValida } from './rotas-util';
import {
  AtualizacaoRotaDto,
  NovaRecolhaDto,
  PaginaRotasDto,
  RecolhaInseridaDto,
  RotaCreateDto,
  RotaDto,
  SubstituicaoParagensDto,
} from './rotas.types';

// Two-key advisory lock space, apart from the route timer's (28, 1).
const CHAVE_LOCK_APROVACAO: [number, number] = [95, 1];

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

function validarAtualizacao(body: unknown): AtualizacaoRotaDto {
  const b = (body ?? {}) as Record<string, unknown>;
  const { operador_id, supervisor_id, hora_inicio } = b;
  if (
    b.estado === RotaEstado.APROVADA &&
    typeof operador_id === 'number' &&
    Number.isInteger(operador_id) &&
    typeof supervisor_id === 'number' &&
    Number.isInteger(supervisor_id)
  ) {
    return { estado: RotaEstado.APROVADA, operador_id, supervisor_id };
  }
  if (
    b.estado === RotaEstado.EM_CURSO &&
    typeof hora_inicio === 'string' &&
    !Number.isNaN(new Date(hora_inicio).getTime())
  ) {
    return { estado: RotaEstado.EM_CURSO, hora_inicio };
  }
  throw new BadRequestException(
    'estado APROVADA exige operador_id e supervisor_id; EM_CURSO exige hora_inicio.',
  );
}

function validarSubstituicao(body: unknown): SubstituicaoParagensDto {
  const b = (body ?? {}) as Partial<SubstituicaoParagensDto>;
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
  return b as SubstituicaoParagensDto;
}

function validarRecolha(body: unknown): NovaRecolhaDto & { quando: Date } {
  const { data_hora, operador_id, observacoes } = (body ?? {}) as Record<
    string,
    unknown
  >;
  const quando = typeof data_hora === 'string' ? new Date(data_hora) : null;
  if (
    typeof data_hora !== 'string' ||
    !quando ||
    Number.isNaN(quando.getTime()) ||
    typeof operador_id !== 'number' ||
    !Number.isInteger(operador_id) ||
    (observacoes != null && typeof observacoes !== 'string')
  ) {
    throw new BadRequestException(
      'data_hora (data-hora) e operador_id (inteiro) são obrigatórios.',
    );
  }
  return {
    data_hora,
    operador_id,
    observacoes: observacoes ?? null,
    quando,
  };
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

  async contarRecolhas(
    dataInicio: string,
    dataFim: string,
  ): Promise<{ total_recolhas: number }> {
    if (!eDataValida(dataInicio) || !eDataValida(dataFim)) {
      throw new BadRequestException(
        'data_inicio e data_fim são obrigatórios no formato AAAA-MM-DD.',
      );
    }
    if (dataInicio > dataFim) {
      throw new BadRequestException(
        'data_inicio não pode ser posterior a data_fim.',
      );
    }

    const total = await this.prisma.recolha.count({
      where: {
        dataHora: {
          gte: new Date(`${dataInicio}T00:00:00.000Z`),
          lte: new Date(`${dataFim}T23:59:59.999Z`),
        },
      },
    });
    return { total_recolhas: total };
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
  // from today or later (any depot). ignorar leaves out that day's own route.
  async contentoresPendentes({
    tx = this.prisma,
    ignorar,
  }: { tx?: Prisma.TransactionClient; ignorar?: RotaDoDia } = {}): Promise<
    string[]
  > {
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
          ...(ignorar && {
            NOT: {
              data: diaUtc(ignorar.data),
              depositoId: ignorar.depositoId,
            },
          }),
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
        const modoTeste = modoTesteRotas();
        const decisao = decidirGravacao({
          existente,
          paragens: ordenadas,
          pendentes: await this.contentoresPendentes({
            tx,
            ignorar: modoTeste
              ? { data: pedido.data, depositoId: pedido.deposito_id }
              : undefined,
          }),
          substituir: pedido.substituir,
          modoTeste,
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
          // Test mode: the old route's collections go first, as they block
          // deleting its stops.
          if (modoTeste) {
            await tx.recolha.deleteMany({
              where: { paragem: { rotaId: decisao.rotaId } },
            });
          }
          // Only while still GERADA, outside test mode: a concurrent request may
          // have replaced or approved it since it was read.
          const { count } = await tx.rota.deleteMany({
            where: {
              id: decisao.rotaId,
              ...(!modoTeste && { estado: RotaEstado.GERADA }),
            },
          });
          if (count === 0) {
            throw new ConflictException(
              `A rota de ${diaLegivel(pedido.data)} foi alterada entretanto.`,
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
            `Já existe uma rota para ${diaLegivel(pedido.data)} neste depósito.`,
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
    pedido: Extract<AtualizacaoRotaDto, { estado: 'APROVADA' }>,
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
    // GERADA routes may share bins (generation skips only active ones), so
    // approval is the gate; the lock queues approvals so both cannot pass (KAN-95).
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CHAVE_LOCK_APROVACAO[0]}::int, ${CHAVE_LOCK_APROVACAO[1]}::int)`;
    // Row lock: a stop change cannot slip in between the bin check and the update.
    if ((await this.bloquearRota(tx, id)) !== RotaEstado.GERADA) {
      throw await this.semTransicao(tx, id);
    }
    const pendentes = new Set(await this.contentoresPendentes({ tx }));
    const ocupados = (
      await tx.paragem.findMany({
        where: { rotaId: id },
        orderBy: { ordem: 'asc' },
        select: { contentorId: true },
      })
    )
      .map((p) => p.contentorId)
      .filter((c) => pendentes.has(c));
    if (ocupados.length > 0) {
      throw new ConflictException(
        `Contentores já numa rota ativa: ${ocupados.join(', ')}.`,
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
        const estado = await this.bloquearRota(tx, id);
        if (estado !== RotaEstado.GERADA) {
          throw new ConflictException(
            `A rota ${id} já não está GERADA (está ${estado}).`,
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
      if (isPrismaErrorCode(erro, 'P2003')) {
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
        const estado = await this.bloquearRota(tx, rotaId);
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
        if (estado !== RotaEstado.EM_CURSO) {
          throw new ConflictException(
            `A rota ${rotaId} não está em curso (está ${estado}).`,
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
      if (isPrismaErrorCode(erro, 'P2002')) {
        throw new ConflictException('Esta paragem já foi recolhida.');
      }
      throw erro;
    }
  }

  // Locks the route row until the transaction ends and returns its state;
  // 404 when there is no such route.
  private async bloquearRota(
    tx: Prisma.TransactionClient,
    id: number,
  ): Promise<RotaEstado> {
    const [rota] = await tx.$queryRaw<{ estado: RotaEstado }[]>`
      SELECT estado FROM core.rotas WHERE id = ${id} FOR UPDATE`;
    if (!rota) throw new NotFoundException('Rota inexistente.');
    return rota.estado;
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
