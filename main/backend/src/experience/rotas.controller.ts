import { Body, Controller, Post } from '@nestjs/common';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators';
import type { RotaDto } from '../core/system-rotas.service';
import { ExperienceInventarioService } from './experience-inventario.service';

interface GerarRotaBody {
  data?: unknown;
  deposito_id?: unknown;
}

// Write side only (KAN-28); listing and reading routes come with KAN-87.
@Controller('exp/rotas')
export class ExperienceRotasController {
  constructor(private readonly servicos: ExperienceInventarioService) {}

  // UC19 manual generation: Process validates and answers 201/400/409/422.
  @Roles(Role.SUPERVISOR)
  @Post('gerar')
  gerar(@Body() body: GerarRotaBody = {}): Promise<RotaDto> {
    return this.servicos.chamarCore<RotaDto>('/process/rotas/gerar', {
      method: 'POST',
      body: JSON.stringify({
        data: body?.data,
        deposito_id: body?.deposito_id,
      }),
    });
  }
}
