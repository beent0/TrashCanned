import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthModule } from '../auth/auth.module';
import { ServiceAuthGuard } from '../auth/service-auth.guard';
import { HealthController } from '../health.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { CoreAuthController } from './auth.controller';
import { CoreAuthService } from './auth.service';
import { CoreMqttService } from './core-mqtt.service';
import { ProcessContentoresController } from './process-contentores.controller';
import { ProcessInventarioService } from './process-inventario.service';
import { ProcessSensoresController } from './process-sensores.controller';
import { SystemContentoresController } from './system-contentores.controller';
import { SystemDepositosController } from './system-depositos.controller';
import { SystemOtimizacaoController } from './system-otimizacao.controller';
import { OtimizacaoOrs } from './otimizacao-ors';
import { SystemRotasController } from './system-rotas.controller';
import { SystemRotasService } from './system-rotas.service';
import { SystemInventarioService } from './system-inventario.service';
import { SystemSensoresController } from './system-sensores.controller';

// Process APIs (Contas e acessos, Inventário, Rotas, Relatórios) + System APIs.
@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [
    HealthController,
    CoreAuthController,
    SystemContentoresController,
    SystemSensoresController,
    SystemDepositosController,
    SystemOtimizacaoController,
    SystemRotasController,
    ProcessContentoresController,
    ProcessSensoresController,
  ],
  providers: [
    CoreAuthService,
    CoreMqttService,
    SystemInventarioService,
    ProcessInventarioService,
    OtimizacaoOrs,
    SystemRotasService,
    { provide: APP_GUARD, useClass: ServiceAuthGuard },
  ],
})
export class CoreModule {}
