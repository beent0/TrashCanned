import {
  BadRequestException,
  Controller,
  Get,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Public } from '../auth/decorators';
import { ParceiroApiKeyGuard } from '../auth/parceiro-api-key.guard';
import type { ContentorDto } from '../core/inventario.types';
import { eDataValida } from '../core/rotas-util';
import { chamarServicoInterno, urlCore } from '../servicos-internos';
import { ExperienceInventarioService } from './experience-inventario.service';

export interface IndicadoresMunicipaisDto {
  periodo: string;
  total_recolhas: number;
  taxa_ocupacao_media: number;
}

@Public()
@UseGuards(ParceiroApiKeyGuard)
@Controller('exp/parceiro')
export class ParceiroController {
  private readonly inventario: ExperienceInventarioService;

  constructor(inventario?: ExperienceInventarioService) {
    this.inventario = inventario ?? new ExperienceInventarioService();
  }

  @Get('contentores')
  contentores(@Query('zona') zona?: unknown): Promise<ContentorDto[]> {
    return this.inventario.listarTodosContentores(zona);
  }

  @Get('indicadores')
  async indicadores(
    @Query('data_inicio') dataInicio?: unknown,
    @Query('data_fim') dataFim?: unknown,
  ): Promise<IndicadoresMunicipaisDto> {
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

    const [{ total_recolhas }, taxaOcupacaoMedia] = await Promise.all([
      chamarServicoInterno<{ total_recolhas: number }>(
        urlCore(),
        `/process/rotas/recolhas/total?${params.toString()}`,
      ),
      this.inventario.obterTaxaOcupacaoMedia(),
    ]);

    return {
      periodo: `${dataInicio} a ${dataFim}`,
      total_recolhas,
      taxa_ocupacao_media: taxaOcupacaoMedia,
    };
  }
}
