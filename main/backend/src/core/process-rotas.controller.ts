import {
  BadRequestException,
  Body,
  Controller,
  Post,
  UnprocessableEntityException,
} from '@nestjs/common';
import { GeracaoRotas, MotivoSemRota } from './geracao-rotas';
import { RotaDto } from './system-rotas.service';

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

const DATA = /^\d{4}-\d{2}-\d{2}$/;

@Controller('process/rotas')
export class ProcessRotasController {
  constructor(private readonly geracao: GeracaoRotas) {}

  // Manual generation (UC19); the 06:00 job calls the same GeracaoRotas.
  @Post('gerar')
  async gerar(@Body() body: GerarRotaBody = {}): Promise<RotaDto> {
    const { data, deposito_id } = body ?? {};
    if (
      (data !== undefined &&
        (typeof data !== 'string' ||
          !DATA.test(data) ||
          Number.isNaN(Date.parse(data)))) ||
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
