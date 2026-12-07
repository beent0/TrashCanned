import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

const ESTADOS = ['NORMAL', 'AVISO', 'CRITICO'] as const;
type NivelEstado = (typeof ESTADOS)[number];

interface ListarQuery {
  estado?: string;
  zona?: string;
}

function lerEstados(valor: string | undefined) {
  if (valor === undefined) return undefined;
  const estados = valor.split(',').map((e) => e.trim());
  const invalido = estados.find((e) => !ESTADOS.includes(e as NivelEstado));
  if (invalido !== undefined) {
    throw new BadRequestException(
      `estado "${invalido}" inválido; use ${ESTADOS.join(', ')}`,
    );
  }
  return estados;
}

// Mesma regra (>=) que os alertas de enchimento (decisão 17).
function nivelEstado(nivel: number, aviso: number, critico: number) {
  if (nivel >= critico) return 'CRITICO';
  if (nivel >= aviso) return 'AVISO';
  return 'NORMAL';
}

@Controller('process/monitorizacao/contentores')
export class ContentoresController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async listar(@Query() query: ListarQuery) {
    const estados = lerEstados(query.estado);
    const linhas = await this.prisma.copiaContentor.findMany({
      where: { ...(query.zona && { zona: query.zona }) },
      orderBy: { contentorId: 'asc' },
    });

    const contentores = linhas.map((c) => {
      const aviso = c.limiarAviso.toNumber();
      const critico = c.limiarCritico.toNumber();
      // A coluna começa a 0: sem nenhuma leitura não há nível (decisão 18).
      const nivel = c.ultimaComunicacao ? c.nivelAtual.toNumber() : null;
      return {
        id: c.contentorId,
        zona: c.zona,
        localizacao: [c.latitude.toNumber(), c.longitude.toNumber()],
        limiar_aviso: aviso,
        limiar_critico: critico,
        ultima_recolha: c.ultimaRecolha?.toISOString() ?? null,
        sensor_id: c.sensorId,
        nivel_atual: nivel,
        nivel_estado:
          nivel === null ? null : nivelEstado(nivel, aviso, critico),
      };
    });

    return estados
      ? contentores.filter(
          (c) => c.nivel_estado !== null && estados.includes(c.nivel_estado),
        )
      : contentores;
  }
}
