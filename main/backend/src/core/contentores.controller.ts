import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Controller('process/contentores')
export class ContentoresController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async listar() {
    return this.prisma.contentor.findMany({
      include: { sensor: true },
      orderBy: { id: 'asc' },
    });
  }
}
