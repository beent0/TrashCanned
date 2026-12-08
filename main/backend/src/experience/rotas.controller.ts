import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { type JwtUserPayload, TOKEN_INVALIDO } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/decorators';
import { inteiro, lerEstadoRota } from '../consultas';
import type { PaginaRotasDto, RotaDto } from '../core/rotas.types';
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

  // UC19 manual generation: Process validates and answers 201/400/409/422.
  @Roles(Role.SUPERVISOR)
  @Post('gerar')
  gerar(@Body() body: GerarRotaBody = {}): Promise<RotaDto> {
    return chamarServicoInterno<RotaDto>(urlCore(), '/process/rotas/gerar', {
      method: 'POST',
      body: { data: body?.data, deposito_id: body?.deposito_id },
    });
  }
}
