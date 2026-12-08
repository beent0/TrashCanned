import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UnprocessableEntityException,
} from '@nestjs/common';
import { inteiro, inteiroOpcional, lerEstadoRota } from '../consultas';
import { chamarServicoInterno, urlSystem } from '../servicos-internos';
import { GeracaoRotas, MotivoSemRota } from './geracao-rotas';
import { eDataValida } from './rotas-util';
import { PaginaRotasDto, RotaDto } from './rotas.types';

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
  constructor(private readonly geracao: GeracaoRotas) {}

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
}
