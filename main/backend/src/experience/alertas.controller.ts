import {
  BadGatewayException,
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  HttpException,
  Param,
  ParseIntPipe,
  Patch,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import {
  getInternalServiceToken,
  type JwtUserPayload,
} from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/decorators';
import { inteiro, lerEstadosAlerta, lerTiposAlerta } from '../consultas';
import { AlertaTipo } from '../monitorizacao/alertas';

interface ListarQuery {
  estado?: string;
  tipo?: string;
  contentor_id?: string;
  page?: string;
  limit?: string;
}

const TIPOS_ENCHIMENTO: AlertaTipo[] = [
  'CONTENTOR_QUASE_CHEIO',
  'CONTENTOR_CHEIO',
];

function tiposVisiveisParaRole(role: Role): AlertaTipo[] | undefined {
  if (role === Role.TECNICO) return ['SENSOR_SEM_COMUNICACAO'];
  if (role === Role.OPERADOR || role === Role.SUPERVISOR) {
    return TIPOS_ENCHIMENTO;
  }
  return undefined;
}

async function pedir<T>(url: string, init?: RequestInit): Promise<T> {
  const indisponivel = 'Serviço de monitorização indisponível.';
  let resposta: Response;
  try {
    resposta = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${getInternalServiceToken()}`,
        ...init?.headers,
      },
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

@Controller('exp/alertas')
export class AlertasController {
  private getMonitorizacaoUrl(): string {
    return (
      process.env.MONITORIZACAO_URL ??
      `http://127.0.0.1:${process.env.PORT ?? 3000}`
    );
  }

  @Roles(Role.ADMIN, Role.SUPERVISOR, Role.OPERADOR, Role.TECNICO)
  @Get()
  async listar(
    @Query() query: ListarQuery,
    @CurrentUser() user: JwtUserPayload | undefined,
  ) {
    if (!user) {
      throw new UnauthorizedException('Token em falta, expirado ou inválido.');
    }

    const page = inteiro('page', query.page, 1, Number.MAX_SAFE_INTEGER);
    const limit = inteiro('limit', query.limit, 20, 100);
    const estados = lerEstadosAlerta(query.estado);
    const tiposPedidos = lerTiposAlerta(query.tipo);
    if (
      query.contentor_id !== undefined &&
      typeof query.contentor_id !== 'string'
    ) {
      throw new BadRequestException('contentor_id inválido.');
    }

    const permitidos = tiposVisiveisParaRole(user.role);
    let tiposEfetivos = tiposPedidos;
    if (permitidos) {
      tiposEfetivos = tiposPedidos
        ? tiposPedidos.filter((t) => permitidos.includes(t))
        : permitidos;
      if (tiposEfetivos.length === 0) {
        return { total: 0, page, limit, items: [] };
      }
    }

    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    if (estados) params.set('estado', estados.join(','));
    if (tiposEfetivos) params.set('tipo', tiposEfetivos.join(','));
    if (query.contentor_id) params.set('contentor_id', query.contentor_id);

    return pedir(
      `${this.getMonitorizacaoUrl()}/api/v1/process/alertas?${params.toString()}`,
    );
  }

  @Roles(Role.SUPERVISOR, Role.OPERADOR, Role.TECNICO)
  @Patch(':alertaId/reconhecer')
  reconhecer(
    @Param('alertaId', ParseIntPipe) alertaId: number,
    @CurrentUser() user: JwtUserPayload | undefined,
  ) {
    return this.alterarEstado(alertaId, 'reconhecer', user);
  }

  @Roles(Role.SUPERVISOR, Role.OPERADOR, Role.TECNICO)
  @Patch(':alertaId/resolver')
  resolver(
    @Param('alertaId', ParseIntPipe) alertaId: number,
    @CurrentUser() user: JwtUserPayload | undefined,
  ) {
    return this.alterarEstado(alertaId, 'resolver', user);
  }

  private async alterarEstado(
    alertaId: number,
    acao: 'reconhecer' | 'resolver',
    user: JwtUserPayload | undefined,
  ) {
    if (!user) {
      throw new UnauthorizedException('Token em falta, expirado ou inválido.');
    }
    if (alertaId < 1) {
      throw new BadRequestException('alertaId tem de ser um inteiro positivo.');
    }
    const alertaUrl = `${this.getMonitorizacaoUrl()}/api/v1/process/alertas/${alertaId}`;
    const { tipo } = await pedir<{ tipo: AlertaTipo }>(alertaUrl);
    const permitidos = tiposVisiveisParaRole(user.role);
    if (permitidos && !permitidos.includes(tipo)) {
      throw new ForbiddenException(
        `Sem permissão para alterar alertas do tipo ${tipo}.`,
      );
    }
    return pedir(`${alertaUrl}/${acao}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ utilizador_id: user.sub }),
    });
  }
}
