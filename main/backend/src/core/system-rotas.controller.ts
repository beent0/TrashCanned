import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { inteiro, inteiroOpcional, lerEstadoRota } from '../consultas';
import { eDataValida } from './rotas-util';
import {
  PaginaRotasDto,
  RecolhaInseridaDto,
  RotaCreateDto,
  RotaDto,
} from './rotas.types';
import { SystemRotasService } from './system-rotas.service';

@Controller('system/rotas')
export class SystemRotasController {
  constructor(private readonly rotas: SystemRotasService) {}

  @Get()
  listar(
    @Query() query: Record<string, unknown> = {},
  ): Promise<PaginaRotasDto> {
    const estado = lerEstadoRota(query.estado);
    const operadorId = inteiroOpcional('operador_id', query.operador_id);
    if (query.data !== undefined && !eDataValida(query.data)) {
      throw new BadRequestException('data tem de ser AAAA-MM-DD.');
    }
    const page = inteiro('page', query.page, 1, Number.MAX_SAFE_INTEGER);
    const limit = inteiro('limit', query.limit, 20, 100);
    return this.rotas.listar({
      estado,
      operadorId,
      data: query.data,
      page,
      limit,
    });
  }

  // data + deposito_id: leave out that day's own route (test mode, KAN-111).
  @Get('contentores-pendentes')
  contentoresPendentes(
    @Query('data') data?: unknown,
    @Query('deposito_id') depositoId?: unknown,
  ): Promise<string[]> {
    if (data === undefined && depositoId === undefined) {
      return this.rotas.contentoresPendentes();
    }
    if (!eDataValida(data)) {
      throw new BadRequestException('data tem de ser AAAA-MM-DD.');
    }
    const deposito = inteiroOpcional('deposito_id', depositoId);
    if (deposito === undefined) {
      throw new BadRequestException('deposito_id é obrigatório com data.');
    }
    return this.rotas.contentoresPendentes(undefined, {
      data,
      depositoId: deposito,
    });
  }

  @Get('recolhas/total')
  totalRecolhas(
    @Query('data_inicio') dataInicio?: unknown,
    @Query('data_fim') dataFim?: unknown,
  ): Promise<{ total_recolhas: number }> {
    if (!eDataValida(dataInicio) || !eDataValida(dataFim)) {
      throw new BadRequestException(
        'data_inicio e data_fim são obrigatórios no formato AAAA-MM-DD.',
      );
    }
    return this.rotas.contarRecolhas(dataInicio, dataFim);
  }

  @Get(':rotaId')
  obter(@Param('rotaId', ParseIntPipe) rotaId: number): Promise<RotaDto> {
    if (rotaId < 1) {
      throw new BadRequestException('rotaId tem de ser um inteiro positivo.');
    }
    return this.rotas.obter(rotaId);
  }

  @Post()
  gravar(@Body() body: Partial<RotaCreateDto>): Promise<RotaDto> {
    return this.rotas.gravar(body);
  }

  // Next lifecycle step only; 409 when the route moved on meanwhile (KAN-57).
  @Patch(':rotaId')
  atualizar(
    @Param('rotaId', ParseIntPipe) rotaId: number,
    @Body() body: unknown,
  ): Promise<RotaDto> {
    return this.rotas.atualizar(rotaId, body);
  }

  @Put(':rotaId/paragens')
  substituirParagens(
    @Param('rotaId', ParseIntPipe) rotaId: number,
    @Body() body: unknown,
  ): Promise<RotaDto> {
    return this.rotas.substituirParagens(rotaId, body);
  }

  @Post(':rotaId/paragens/:paragemId/recolhas')
  inserirRecolha(
    @Param('rotaId', ParseIntPipe) rotaId: number,
    @Param('paragemId', ParseIntPipe) paragemId: number,
    @Body() body: unknown,
  ): Promise<RecolhaInseridaDto> {
    return this.rotas.inserirRecolha(rotaId, paragemId, body);
  }
}
