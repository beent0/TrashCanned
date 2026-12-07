import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type NivelEstado = 'NORMAL' | 'AVISO' | 'CRITICO';

const ESTADOS_VALIDOS = new Set<NivelEstado>(['NORMAL', 'AVISO', 'CRITICO']);

export function calcularNivelEstado(
  nivelAtual: number,
  limiarAviso: number,
  limiarCritico: number,
): NivelEstado {
  if (nivelAtual >= limiarCritico) return 'CRITICO';
  if (nivelAtual >= limiarAviso) return 'AVISO';
  return 'NORMAL';
}

@Controller('process/monitorizacao/contentores')
export class MonitorizacaoContentoresController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async listar(
    @Query('estado') estadoRaw?: string,
    @Query('zona') zona?: string,
  ) {
    let estadosFiltro: Set<NivelEstado> | null = null;
    if (estadoRaw !== undefined && estadoRaw.trim() !== '') {
      const partes = estadoRaw
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      for (const p of partes) {
        if (!ESTADOS_VALIDOS.has(p as NivelEstado)) {
          throw new BadRequestException(`Estado inválido: ${p}`);
        }
      }
      if (partes.length > 0) {
        estadosFiltro = new Set(partes as NivelEstado[]);
      }
    }

    const where: Prisma.CopiaContentorWhereInput = {};
    if (zona !== undefined && zona.trim() !== '') {
      where.zona = { contains: zona.trim(), mode: 'insensitive' };
    }

    const copias = await this.prisma.copiaContentor.findMany({
      where,
      orderBy: { contentorId: 'asc' },
    });

    const resultado = copias.map((c) => {
      const nivelAtual = Number(c.nivelAtual);
      const limiarAviso = Number(c.limiarAviso);
      const limiarCritico = Number(c.limiarCritico);
      const nivelEstado = calcularNivelEstado(
        nivelAtual,
        limiarAviso,
        limiarCritico,
      );

      return {
        id: c.contentorId,
        zona: c.zona,
        localizacao: [Number(c.latitude), Number(c.longitude)] as [
          number,
          number,
        ],
        capacidade_l: 0,
        nivel_atual: nivelAtual,
        nivel_estado: nivelEstado,
        limiar_aviso: limiarAviso,
        limiar_critico: limiarCritico,
        ultima_recolha: null,
        sensor_id: c.sensorId,
        ultima_comunicacao: c.ultimaComunicacao
          ? c.ultimaComunicacao.toISOString()
          : null,
      };
    });

    if (!estadosFiltro) {
      return resultado;
    }

    return resultado.filter((item) => estadosFiltro.has(item.nivel_estado));
  }
}
