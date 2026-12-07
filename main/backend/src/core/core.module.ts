import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthModule } from '../auth/auth.module';
import { ServiceAuthGuard } from '../auth/service-auth.guard';
import { HealthController } from '../health.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { CoreAuthController } from './auth.controller';
import { CoreAuthService } from './auth.service';
import { ContentoresController } from './contentores.controller';

// Process APIs (Contas e acessos, Inventário, Rotas, Relatórios) + System APIs.
@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [HealthController, ContentoresController, CoreAuthController],
  providers: [
    CoreAuthService,
    { provide: APP_GUARD, useClass: ServiceAuthGuard },
  ],
})
export class CoreModule {}
