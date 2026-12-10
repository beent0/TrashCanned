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
  UnprocessableEntityException,
} from '@nestjs/common';
import { inteiro, inteiroOpcional, lerEstadoRota } from '../consultas';
import { chamarServicoInterno, urlSystem } from '../servicos-internos';
import { CicloVidaRotas } from './ciclo-vida-rotas';
import { GeracaoRotas, MotivoSemRota } from './geracao-rotas';
import { Coordenadas, eDataValida } from './rotas-util';
import { PaginaRotasDto, RecolhaDto, RotaDto } from './rotas.types';

// An integer id from the body, or 400.
function idObrigatorio(nome: string, valor: unknown): number {
  if (!Number.isInteger(valor) || (valor as number) < 1) {
    throw new BadRequestException(`${nome} tem de ser um inteiro positivo.`);
  }
  return valor as number;
}

interface GerarRotaBody {
  data?: string;
  deposito_id?: number;
}

const MENSAGENS: Record<MotivoSemRota, string> = {
  sem_contentores:
    'Nenhum contentor elegível: nenhum atingiu o limiar de aviso ou já estão numa rota ativa.',
  sem_deposito: 'Depósito inexistente.',
  rota_existente: 'Já existe uma rota para este dia.',
};

@Controller('process/rotas')
export class ProcessRotasController {
  constructor(
    private readonly geracao: GeracaoRotas,
    private readonly ciclo: CicloVidaRotas,
  ) {}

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

    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    if (estado) params.set('estado', estado);
    if (operadorId !== undefined) params.set('operador_id', String(operadorId));
    if (query.data) params.set('data', query.data);

    return chamarServicoInterno<PaginaRotasDto>(
      urlSystem(),
      `/system/rotas?${params.toString()}`,
    );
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
    if (dataInicio > dataFim) {
      throw new BadRequestException(
        'data_inicio não pode ser posterior a data_fim.',
      );
    }
    const params = new URLSearchParams({
      data_inicio: dataInicio,
      data_fim: dataFim,
    });
    return chamarServicoInterno<{ total_recolhas: number }>(
      urlSystem(),
      `/system/rotas/recolhas/total?${params.toString()}`,
    );
  }

  @Get(':rotaId')
  obter(@Param('rotaId', ParseIntPipe) rotaId: number): Promise<RotaDto> {
    if (rotaId < 1) {
      throw new BadRequestException('rotaId tem de ser um inteiro positivo.');
    }
    return chamarServicoInterno<RotaDto>(
      urlSystem(),
      `/system/rotas/${rotaId}`,
    );
  }

  // KAN-110: street path for the route map; 503 when ORS is unavailable.
  @Get(':rotaId/trajeto')
  trajeto(
    @Param('rotaId', ParseIntPipe) rotaId: number,
  ): Promise<{ coordenadas: Coordenadas[] }> {
    return this.ciclo.trajeto(rotaId);
  }

  // Manual generation (UC19); the 06:00 job calls the same GeracaoRotas.
  @Post('gerar')
  async gerar(@Body() body: GerarRotaBody = {}): Promise<RotaDto> {
    const { data, deposito_id } = body ?? {};
    if (
      (data !== undefined && !eDataValida(data)) ||
      (deposito_id !== undefined && !Number.isInteger(deposito_id))
    ) {
      throw new BadRequestException(
        'data tem de ser AAAA-MM-DD e deposito_id um inteiro.',
      );
    }
    const resultado = await this.geracao.gerar({
      origem: 'manual',
      data,
      depositoId: deposito_id,
    });
    if (!resultado.gerada) {
      throw new UnprocessableEntityException(MENSAGENS[resultado.motivo]);
    }
    return resultado.rota;
  }

  // UC10–UC13 (KAN-57): the rules live in CicloVidaRotas.
  @Patch(':rotaId/aprovar')
  aprovar(
    @Param('rotaId', ParseIntPipe) rotaId: number,
    @Body() body: { operador_id?: unknown; supervisor_id?: unknown } = {},
  ): Promise<RotaDto> {
    return this.ciclo.aprovar(rotaId, {
      operadorId: idObrigatorio('operador_id', body?.operador_id),
      supervisorId: idObrigatorio('supervisor_id', body?.supervisor_id),
    });
  }

  @Put(':rotaId/ajustar')
  ajustar(
    @Param('rotaId', ParseIntPipe) rotaId: number,
    @Body() body: { paragens?: unknown } = {},
  ): Promise<RotaDto> {
    return this.ciclo.ajustar(rotaId, body?.paragens);
  }

  @Patch(':rotaId/iniciar')
  iniciar(
    @Param('rotaId', ParseIntPipe) rotaId: number,
    @Body() body: { operador_id?: unknown } = {},
  ): Promise<RotaDto> {
    return this.ciclo.iniciar(rotaId, {
      operadorId: idObrigatorio('operador_id', body?.operador_id),
    });
  }

  @Post(':rotaId/paragens/:paragemId/recolhas')
  registarRecolha(
    @Param('rotaId', ParseIntPipe) rotaId: number,
    @Param('paragemId', ParseIntPipe) paragemId: number,
    @Body()
    body: {
      data_hora?: unknown;
      observacoes?: unknown;
      operador_id?: unknown;
    } = {},
  ): Promise<RecolhaDto> {
    if (body?.observacoes != null && typeof body.observacoes !== 'string') {
      throw new BadRequestException('observacoes tem de ser texto.');
    }
    return this.ciclo.registarRecolha(rotaId, paragemId, {
      operadorId: idObrigatorio('operador_id', body?.operador_id),
      dataHora: body?.data_hora,
      observacoes: body?.observacoes ?? null,
    });
  }
}
