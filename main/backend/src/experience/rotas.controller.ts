import { Body, Controller, Post } from '@nestjs/common';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators';
import type { RotaDto } from '../core/rotas.types';
import { chamarServicoInterno, urlCore } from '../servicos-internos';

interface GerarRotaBody {
  data?: unknown;
  deposito_id?: unknown;
}

// Write side only (KAN-28); listing and reading routes come with KAN-87.
@Controller('exp/rotas')
export class ExperienceRotasController {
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
