import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { type JwtUserPayload, TOKEN_INVALIDO } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/decorators';
import { inteiro, lerEstadoRota } from '../consultas';
import type { PaginaRotasDto, RecolhaDto, RotaDto } from '../core/rotas.types';
import { chamarServicoInterno, urlCore } from '../servicos-internos';

interface GerarRotaBody {
  data?: unknown;
  deposito_id?: unknown;
}

@Controller('exp/rotas')
export class ExperienceRotasController {
  // List routes (OPERADOR: assigned routes only).
  @Roles(Role.SUPERVISOR, Role.OPERADOR)
  @Get()
  listar(
    @Query() query: Record<string, unknown> = {},
    @CurrentUser() user: JwtUserPayload | undefined,
  ): Promise<PaginaRotasDto> {
    if (!user) {
      throw new UnauthorizedException(TOKEN_INVALIDO);
    }
    const estado = lerEstadoRota(query.estado);
    const page = inteiro('page', query.page, 1, Number.MAX_SAFE_INTEGER);
    const limit = inteiro('limit', query.limit, 20, 100);

    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    if (estado) params.set('estado', estado);
    if (user.role === Role.OPERADOR) {
      params.set('operador_id', String(user.sub));
    }

    return chamarServicoInterno<PaginaRotasDto>(
      urlCore(),
      `/process/rotas?${params.toString()}`,
    );
  }

  // Route detail (OPERADOR: only if assigned to them).
  @Roles(Role.SUPERVISOR, Role.OPERADOR)
  @Get(':rotaId')
  async obter(
    @Param('rotaId', ParseIntPipe) rotaId: number,
    @CurrentUser() user: JwtUserPayload | undefined,
  ): Promise<RotaDto> {
    if (!user) {
      throw new UnauthorizedException(TOKEN_INVALIDO);
    }
    if (rotaId < 1) {
      throw new BadRequestException('rotaId tem de ser um inteiro positivo.');
    }
    const rota = await chamarServicoInterno<RotaDto>(
      urlCore(),
      `/process/rotas/${rotaId}`,
    );
    if (user.role === Role.OPERADOR && rota.operador_id !== user.sub) {
      throw new ForbiddenException('Sem permissão para aceder a esta rota.');
    }
    return rota;
  }

  // KAN-110: street path for the route map; same access rule as the detail.
  @Roles(Role.SUPERVISOR, Role.OPERADOR)
  @Get(':rotaId/trajeto')
  async trajeto(
    @Param('rotaId', ParseIntPipe) rotaId: number,
    @CurrentUser() user: JwtUserPayload | undefined,
  ): Promise<{ coordenadas: [number, number][] }> {
    await this.obter(rotaId, user);
    return chamarServicoInterno<{ coordenadas: [number, number][] }>(
      urlCore(),
      `/process/rotas/${rotaId}/trajeto`,
    );
  }

  // UC19 manual generation: Process validates and answers 201/400/409/422.
  @Roles(Role.SUPERVISOR)
  @Post('gerar')
  gerar(@Body() body: GerarRotaBody = {}): Promise<RotaDto> {
    return chamarServicoInterno<RotaDto>(urlCore(), '/process/rotas/gerar', {
      method: 'POST',
      body: { data: body?.data, deposito_id: body?.deposito_id },
    });
  }

  // UC10: approve and assign an operator; the supervisor is the caller.
  @Roles(Role.SUPERVISOR)
  @Patch(':rotaId/aprovar')
  aprovar(
    @Param('rotaId', ParseIntPipe) rotaId: number,
    @Body() body: { operador_id?: unknown } = {},
    @CurrentUser() user: JwtUserPayload | undefined,
  ): Promise<RotaDto> {
    if (!user) throw new UnauthorizedException(TOKEN_INVALIDO);
    return chamarServicoInterno<RotaDto>(
      urlCore(),
      `/process/rotas/${rotaId}/aprovar`,
      {
        method: 'PATCH',
        body: { operador_id: body?.operador_id, supervisor_id: user.sub },
      },
    );
  }

  // UC11: Process validates the stops and answers 400/409/422.
  @Roles(Role.SUPERVISOR)
  @Put(':rotaId/ajustar')
  ajustar(
    @Param('rotaId', ParseIntPipe) rotaId: number,
    @Body() body: { paragens?: unknown } = {},
  ): Promise<RotaDto> {
    return chamarServicoInterno<RotaDto>(
      urlCore(),
      `/process/rotas/${rotaId}/ajustar`,
      { method: 'PUT', body: { paragens: body?.paragens } },
    );
  }

  // UC12: only the assigned operator (403 otherwise, as GET /:rotaId).
  @Roles(Role.OPERADOR)
  @Patch(':rotaId/iniciar')
  async iniciar(
    @Param('rotaId', ParseIntPipe) rotaId: number,
    @CurrentUser() user: JwtUserPayload | undefined,
  ): Promise<RotaDto> {
    const operadorId = await this.operadorDaRota(rotaId, user);
    return chamarServicoInterno<RotaDto>(
      urlCore(),
      `/process/rotas/${rotaId}/iniciar`,
      { method: 'PATCH', body: { operador_id: operadorId } },
    );
  }

  // UC13: only the assigned operator registers pickups on the route.
  @Roles(Role.OPERADOR)
  @Post(':rotaId/paragens/:paragemId/recolhas')
  async registarRecolha(
    @Param('rotaId', ParseIntPipe) rotaId: number,
    @Param('paragemId', ParseIntPipe) paragemId: number,
    @Body() body: { data_hora?: unknown; observacoes?: unknown } = {},
    @CurrentUser() user: JwtUserPayload | undefined,
  ): Promise<RecolhaDto> {
    const operadorId = await this.operadorDaRota(rotaId, user);
    return chamarServicoInterno<RecolhaDto>(
      urlCore(),
      `/process/rotas/${rotaId}/paragens/${paragemId}/recolhas`,
      {
        method: 'POST',
        body: {
          data_hora: body?.data_hora,
          observacoes: body?.observacoes,
          operador_id: operadorId,
        },
      },
    );
  }

  // The caller's id when the route is assigned to them; 403 otherwise.
  private async operadorDaRota(
    rotaId: number,
    user: JwtUserPayload | undefined,
  ): Promise<number> {
    if (!user) throw new UnauthorizedException(TOKEN_INVALIDO);
    const rota = await chamarServicoInterno<RotaDto>(
      urlCore(),
      `/process/rotas/${rotaId}`,
    );
    if (rota.operador_id !== user.sub) {
      throw new ForbiddenException('Esta rota não está atribuída a si.');
    }
    return user.sub;
  }
}
