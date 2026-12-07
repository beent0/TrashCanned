import {
  BadGatewayException,
  Controller,
  Get,
  HttpException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { getInternalServiceToken } from '../auth/auth.types';
import { Roles } from '../auth/decorators';

@Controller('exp/contentores')
export class ContentoresController {
  @Roles(Role.ADMIN, Role.SUPERVISOR, Role.OPERADOR, Role.TECNICO)
  @Get()
  async listar() {
    const coreUrl = process.env.CORE_URL ?? 'http://localhost:3000';
    let resposta: Response;
    try {
      resposta = await fetch(`${coreUrl}/api/v1/process/contentores`, {
        headers: {
          Authorization: `Bearer ${getInternalServiceToken()}`,
        },
      });
    } catch {
      throw new BadGatewayException('Serviço de inventário indisponível.');
    }

    const dados = (await resposta.json().catch(() => ({}))) as unknown;
    if (!resposta.ok) {
      throw new HttpException(
        (dados as { message?: string })?.message ??
          'Erro ao listar contentores.',
        resposta.status,
      );
    }

    return dados;
  }
}
