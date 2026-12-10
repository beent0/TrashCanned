import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import {
  OtimizacaoOrs,
  PedidoDirecoes,
  PedidoOtimizacao,
  RespostaDirecoes,
  RespostaOtimizacao,
} from './otimizacao-ors';

const eCoordenadas = (v: unknown): boolean =>
  Array.isArray(v) &&
  v.length === 2 &&
  v.every((n) => typeof n === 'number' && Number.isFinite(n));

@Controller('system/otimizacao')
export class SystemOtimizacaoController {
  constructor(private readonly ors: OtimizacaoOrs) {}

  @Post('calcular')
  @HttpCode(HttpStatus.OK)
  calcular(
    @Body() body: Partial<PedidoOtimizacao>,
  ): Promise<RespostaOtimizacao> {
    const contentores = body?.contentores;
    if (
      !eCoordenadas(body?.ponto_partida) ||
      !Array.isArray(contentores) ||
      contentores.length === 0 ||
      !contentores.every(
        (c) =>
          typeof c?.contentor_id === 'string' &&
          eCoordenadas(c.localizacao) &&
          (c.prioridade === undefined ||
            (Number.isInteger(c.prioridade) &&
              c.prioridade >= 0 &&
              c.prioridade <= 100)),
      )
    ) {
      throw new BadRequestException(
        'ponto_partida e contentores[] (contentor_id, localizacao, prioridade 0-100) são obrigatórios.',
      );
    }
    return this.ors.calcular(body as PedidoOtimizacao);
  }

  @Post('direcoes')
  @HttpCode(HttpStatus.OK)
  direcoes(@Body() body: Partial<PedidoDirecoes>): Promise<RespostaDirecoes> {
    const paragens = body?.paragens;
    if (
      !eCoordenadas(body?.ponto_partida) ||
      !Array.isArray(paragens) ||
      paragens.length === 0 ||
      !paragens.every(eCoordenadas)
    ) {
      throw new BadRequestException(
        'ponto_partida e paragens[] (coordenadas [lat, lng]) são obrigatórios.',
      );
    }
    return this.ors.direcoes(body as PedidoDirecoes);
  }
}
