import {
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  Query,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators';
import { inteiro, lerEstados, NivelEstado } from '../consultas';

interface ListarQuery {
  zona?: string;
  estado?: string;
  page?: string;
  limit?: string;
}

// Forma do core hoje: Prisma serializado, decimais como texto.
interface ContentorCore {
  id: string;
  zona: string;
  latitude: string;
  longitude: string;
  capacidadeL: string;
  limiarAviso: string;
  limiarCritico: string;
  ultimaRecolha: string | null;
  sensor: { id: string } | null;
}

interface NivelMonitorizacao {
  id: string;
  nivel_atual: number | null;
  nivel_estado: NivelEstado | null;
}

async function pedir<T>(url: string, indisponivel: string): Promise<T> {
  let resposta: Response;
  try {
    resposta = await fetch(url, {
      headers: { Authorization: `Bearer ${getInternalServiceToken()}` },
    });
  } catch {
    throw new BadGatewayException(indisponivel);
  }

  const dados = (await resposta.json().catch(() => ({}))) as unknown;
  if (!resposta.ok) {
    throw new HttpException(
      (dados as { message?: string })?.message ?? indisponivel,
      resposta.status,
    );
  }
  return dados as T;
}

@Controller('exp/contentores')
export class ContentoresController {
  constructor(private readonly inventario: ExperienceInventarioService) {}

  @Roles(Role.ADMIN, Role.SUPERVISOR, Role.OPERADOR, Role.TECNICO)
  @Get()
  async listar(@Query() query: ListarQuery) {
    const page = inteiro('page', query.page, 1, Number.MAX_SAFE_INTEGER);
    const limit = inteiro('limit', query.limit, 20, 100);
    const estados = lerEstados(query.estado);

    const coreUrl = process.env.CORE_URL ?? 'http://localhost:3000';
    const monitorizacaoUrl =
      process.env.MONITORIZACAO_URL ?? 'http://localhost:3000';
    const [contentores, niveis] = await Promise.all([
      pedir<ContentorCore[]>(
        `${coreUrl}/api/v1/process/contentores`,
        'Serviço de inventário indisponível.',
      ),
      pedir<NivelMonitorizacao[]>(
        `${monitorizacaoUrl}/api/v1/process/monitorizacao/contentores`,
        'Serviço de monitorização indisponível.',
      ),
    ]);

    const nivelPorId = new Map(niveis.map((n) => [n.id, n]));
    // shortcut: junta, filtra e pagina em memória; com milhares de contentores, passar os filtros aos serviços.
    const filtrados = contentores
      .map((c) => {
        const nivel = nivelPorId.get(c.id);
        return {
          id: c.id,
          zona: c.zona,
          localizacao: [Number(c.latitude), Number(c.longitude)],
          capacidade_l: Number(c.capacidadeL),
          nivel_atual: nivel?.nivel_atual ?? null,
          nivel_estado: nivel?.nivel_estado ?? null,
          limiar_aviso: Number(c.limiarAviso),
          limiar_critico: Number(c.limiarCritico),
          ultima_recolha: c.ultimaRecolha,
          sensor_id: c.sensor?.id ?? null,
        };
      })
      .filter((c) => !query.zona || c.zona === query.zona)
      .filter(
        (c) =>
          !estados ||
          (c.nivel_estado !== null && estados.includes(c.nivel_estado)),
      );

    return {
      total: filtrados.length,
      page,
      limit,
      items: filtrados.slice((page - 1) * limit, page * limit),
    };
  }
}
