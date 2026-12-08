import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
} from '@nestjs/common';
import { Deposito } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { Coordenadas } from './rotas-util';

export interface DepositoDto {
  id: number;
  nome: string;
  localizacao: Coordenadas;
}

const paraDto = (d: Deposito): DepositoDto => ({
  id: d.id,
  nome: d.nome,
  localizacao: [d.latitude.toNumber(), d.longitude.toNumber()],
});

// Read-only: depots come from the seed (KAN-28); managing them is out of scope.
@Controller('system/depositos')
export class SystemDepositosController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async listar(): Promise<DepositoDto[]> {
    const depositos = await this.prisma.deposito.findMany({
      orderBy: { id: 'asc' },
    });
    return depositos.map(paraDto);
  }

  @Get(':depositoId')
  async obter(
    @Param('depositoId', ParseIntPipe) depositoId: number,
  ): Promise<DepositoDto> {
    const deposito = await this.prisma.deposito.findUnique({
      where: { id: depositoId },
    });
    if (!deposito) {
      throw new NotFoundException(`Depósito ${depositoId} não encontrado.`);
    }
    return paraDto(deposito);
  }
}
