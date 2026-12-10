import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Logger,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Query,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Alerta, Prisma } from '@prisma/client';
import { inteiro, lerEstadosAlerta, lerTiposAlerta } from '../consultas';
import { PrismaService } from '../prisma/prisma.service';
import { alertaParaEvento, ESTADOS_ABERTOS } from './alertas';
import { Publicador } from './publicador';
import { TOPICO_ALERTA_ATUALIZADO } from './topicos';

interface ListarQuery {
  estado?: string;
  tipo?: string;
  contentor_id?: string;
  page?: string;
  limit?: string;
}

interface AcaoAlertaBody {
  utilizador_id?: unknown;
}

function validarUtilizadorId(body: AcaoAlertaBody | undefined): number {
  const id = body?.utilizador_id;
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 1) {
    throw new BadRequestException(
      'utilizador_id tem de ser um inteiro positivo.',
    );
  }
  return id;
}

function validarAlertaId(alertaId: number): void {
  if (alertaId < 1) {
    throw new BadRequestException('alertaId tem de ser um inteiro positivo.');
  }
}

@Controller('process/alertas')
export class AlertasController {
  private readonly logger = new Logger(AlertasController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly publicador: Publicador,
  ) {}

  @Get()
  async listar(@Query() query: ListarQuery) {
    const page = inteiro('page', query.page, 1, Number.MAX_SAFE_INTEGER);
    const limit = inteiro('limit', query.limit, 20, 100);
    const estados = lerEstadosAlerta(query.estado);
    const tipos = lerTiposAlerta(query.tipo);
    if (
      query.contentor_id !== undefined &&
      typeof query.contentor_id !== 'string'
    ) {
      throw new BadRequestException('contentor_id inválido.');
    }

    const where: Prisma.AlertaWhereInput = {
      ...(estados && { estado: { in: estados } }),
      ...(tipos && { tipo: { in: tipos } }),
      ...(query.contentor_id && { contentorId: query.contentor_id }),
    };

    const [total, linhas] = await Promise.all([
      this.prisma.alerta.count({ where }),
      this.prisma.alerta.findMany({
        where,
        orderBy: [{ estado: 'asc' }, { data: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return {
      total,
      page,
      limit,
      items: linhas.map(alertaParaEvento),
    };
  }

  @Get(':alertaId')
  async obter(@Param('alertaId', ParseIntPipe) alertaId: number) {
    return alertaParaEvento(await this.carregarAlerta(alertaId));
  }

  @Patch(':alertaId/reconhecer')
  async reconhecer(
    @Param('alertaId', ParseIntPipe) alertaId: number,
    @Body() body: AcaoAlertaBody | undefined,
  ) {
    validarAlertaId(alertaId);
    const utilizadorId = validarUtilizadorId(body);
    const [atualizado] = await this.prisma.alerta.updateManyAndReturn({
      where: { id: alertaId, estado: 'ATIVO' },
      data: {
        estado: 'RECONHECIDO',
        reconhecidoPorId: utilizadorId,
      },
    });
    if (!atualizado) {
      const existente = await this.carregarAlerta(alertaId);
      throw new UnprocessableEntityException(
        `Alerta no estado ${existente.estado} não pode ser reconhecido.`,
      );
    }

    const evento = alertaParaEvento(atualizado);
    await this.publicarAtualizacao(evento);
    return evento;
  }

  @Patch(':alertaId/resolver')
  async resolver(
    @Param('alertaId', ParseIntPipe) alertaId: number,
    @Body() body: AcaoAlertaBody | undefined,
  ) {
    validarAlertaId(alertaId);
    const utilizadorId = validarUtilizadorId(body);
    const [atualizado] = await this.prisma.alerta.updateManyAndReturn({
      where: { id: alertaId, estado: { in: ESTADOS_ABERTOS } },
      data: {
        estado: 'RESOLVIDO',
        resolvidoPorId: utilizadorId,
      },
    });
    if (!atualizado) {
      await this.carregarAlerta(alertaId);
      throw new UnprocessableEntityException(
        'Alerta já se encontra resolvido.',
      );
    }

    const evento = alertaParaEvento(atualizado);
    await this.publicarAtualizacao(evento);
    return evento;
  }

  private async carregarAlerta(alertaId: number): Promise<Alerta> {
    validarAlertaId(alertaId);
    const alerta = await this.prisma.alerta.findUnique({
      where: { id: alertaId },
    });
    if (!alerta) {
      throw new NotFoundException('Alerta não encontrado.');
    }
    return alerta;
  }

  private async publicarAtualizacao(
    evento: ReturnType<typeof alertaParaEvento>,
  ) {
    try {
      await this.publicador.publicar(TOPICO_ALERTA_ATUALIZADO, evento);
    } catch (erro: unknown) {
      this.logger.warn(
        JSON.stringify({
          evento: 'erro_publicacao_alerta',
          alerta_id: evento.id,
          erro: String(erro),
        }),
      );
    }
  }
}
