import { Module } from '@nestjs/common';
import { HealthController } from '../health.controller';
import { PrismaModule } from '../prisma/prisma.module';

// Process APIs (Contas e acessos, Inventário, Rotas, Relatórios) + System APIs.
@Module({
  imports: [PrismaModule],
  controllers: [HealthController],
})
export class CoreModule {}
