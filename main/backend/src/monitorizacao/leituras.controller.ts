import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { lerDataIso } from './data-iso';

interface ListarQuery {
  sensor_id?: string;
  contentor_id?: string;
  data_inicio?: string;
  data_fim?: string;
  page?: string;
  limit?: string;
}

function inteiro(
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

function data(nome: string, valor: string | undefined) {
  if (valor === undefined) return undefined;
  const d = lerDataIso(valor);
  if (!d)
    throw new BadRequestException(`${nome} não é uma data-hora ISO válida`);
  return d;
}

@Controller('process/monitorizacao/leituras')
export class LeiturasController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async listar(@Query() query: ListarQuery) {
    const page = inteiro('page', query.page, 1, Number.MAX_SAFE_INTEGER);
    const limit = inteiro('limit', query.limit, 20, 100);
    const inicio = data('data_inicio', query.data_inicio);
    const fim = data('data_fim', query.data_fim);

    const where: Prisma.LeituraWhereInput = {
      ...(query.sensor_id && { sensorId: query.sensor_id }),
      ...(query.contentor_id && { contentorId: query.contentor_id }),
      ...((inicio || fim) && { dataHora: { gte: inicio, lte: fim } }),
    };
    const [total, linhas] = await Promise.all([
      this.prisma.leitura.count({ where }),
      this.prisma.leitura.findMany({
        where,
        orderBy: { dataHora: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return {
      total,
      page,
      limit,
      items: linhas.map((l) => ({
        id: Number(l.id),
        sensor_id: l.sensorId,
        contentor_id: l.contentorId,
        nivel_medido: l.nivelMedido.toNumber(),
        nivel_enchimento: l.nivelEnchimento.toNumber(),
        data_hora: l.dataHora.toISOString(),
      })),
    };
  }
}
