import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { AuthModule } from '../auth/auth.module';
import { ServiceAuthGuard } from '../auth/service-auth.guard';
import { EstadoMqtt } from '../estado-mqtt';
import { ESPERA_ENCERRAMENTO_MS } from '../encerramento';
import { HealthController } from '../health.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { CoreAuthController } from './auth.controller';
import { CoreAuthService } from './auth.service';
import {
  CicloVidaRotas,
  ClienteCicloVidaRotas,
  PublicadorCicloVidaRotas,
} from './ciclo-vida-rotas';
import { ClienteCicloVidaRotasHttp } from './cliente-ciclo-vida-rotas.http';
import { ClienteRotasHttp } from './cliente-rotas.http';
import { CoreMqttService } from './core-mqtt.service';
import { ClienteRotas, GeracaoRotas, PublicadorRotas } from './geracao-rotas';
import { OtimizacaoOrs } from './otimizacao-ors';
import { RELOGIO } from './relogio';
import { ProcessContentoresController } from './process-contentores.controller';
import { ProcessInventarioService } from './process-inventario.service';
import { ProcessRotasController } from './process-rotas.controller';
import { ProcessSensoresController } from './process-sensores.controller';
import { SystemContentoresController } from './system-contentores.controller';
import { SystemDepositosController } from './system-depositos.controller';
import { SystemInventarioService } from './system-inventario.service';
import { SystemOtimizacaoController } from './system-otimizacao.controller';
import { SystemRotasController } from './system-rotas.controller';
import { SystemRotasService } from './system-rotas.service';
import { SystemSensoresController } from './system-sensores.controller';
import { TemporizadorRotas } from './temporizador-rotas';
import { SystemUtilizadoresController } from './system-utilizadores.controller';
import { ProcessUtilizadoresController } from './process-utilizadores.controller';
import { ProcessUtilizadoresService } from './process-utilizadores.service';
import { SystemUtilizadoresService } from './system-utilizadores.service';

// Process APIs (Contas e acessos, Inventário, Rotas, Relatórios) + System APIs.
@Module({
  imports: [
    PrismaModule,
    AuthModule,
    ScheduleModule.forRoot(),
    TerminusModule.forRoot({
      gracefulShutdownTimeoutMs: ESPERA_ENCERRAMENTO_MS,
    }),
  ],
  controllers: [
    HealthController,
    CoreAuthController,
    SystemContentoresController,
    SystemSensoresController,
    SystemDepositosController,
    SystemOtimizacaoController,
    SystemRotasController,
    SystemUtilizadoresController,
    ProcessUtilizadoresController,
    ProcessContentoresController,
    ProcessSensoresController,
    ProcessRotasController,
  ],
  providers: [
    CoreAuthService,
    CoreMqttService,
    SystemInventarioService,
    ProcessInventarioService,
    OtimizacaoOrs,
    SystemRotasService,
    GeracaoRotas,
    TemporizadorRotas,
    SystemUtilizadoresService,
    ProcessUtilizadoresService,
    { provide: ClienteRotas, useClass: ClienteRotasHttp },
    { provide: PublicadorRotas, useExisting: CoreMqttService },
    { provide: EstadoMqtt, useExisting: CoreMqttService },
    CicloVidaRotas,
    { provide: ClienteCicloVidaRotas, useClass: ClienteCicloVidaRotasHttp },
    { provide: PublicadorCicloVidaRotas, useExisting: CoreMqttService },
    { provide: RELOGIO, useValue: () => new Date() },
    { provide: APP_GUARD, useClass: ServiceAuthGuard },
  ],
})
export class CoreModule {}
