import { AlertasController } from './alertas.controller';
import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { AuthModule } from '../auth/auth.module';
import { ServiceAuthGuard } from '../auth/service-auth.guard';
import { EstadoMqtt } from '../estado-mqtt';
import { ESPERA_ENCERRAMENTO_MS } from '../encerramento';
import { HealthController } from '../health.controller';
import { ContentoresController } from './contentores.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { IngestaoLeituras, LeiturasRepository } from './ingestao-leituras';
import { Publicador } from './publicador';
import { LeiturasController } from './leituras.controller';
import { LeiturasPrismaRepository } from './leituras.prisma-repository';
import { MqttService } from './mqtt.service';
import {
  ProcessamentoRecolhas,
  RecolhasRepository,
} from './processamento-recolhas';
import { RecolhasPrismaRepository } from './recolhas.prisma-repository';
import { ContentoresPrismaRepository } from './contentores.prisma-repository';
import {
  ContentoresRepository,
  SincronizacaoContentores,
} from './sincronizacao-contentores';
import { SensoresPrismaRepository } from './sensores.prisma-repository';
import {
  lerJanelaSemComunicacao,
  TemporizadorSensores,
} from './temporizador-sensores';
import {
  JANELA_SEM_COMUNICACAO,
  SensoresRepository,
  VerificacaoSensores,
} from './verificacao-sensores';

// Monitorização e Alertas: leituras MQTT, limiares, alertas, sensores sem comunicação.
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
    LeiturasController,
    ContentoresController,
    AlertasController,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ServiceAuthGuard },
    IngestaoLeituras,
    MqttService,
    { provide: Publicador, useExisting: MqttService },
    { provide: EstadoMqtt, useExisting: MqttService },
    { provide: LeiturasRepository, useClass: LeiturasPrismaRepository },
    ProcessamentoRecolhas,
    { provide: RecolhasRepository, useClass: RecolhasPrismaRepository },
    SincronizacaoContentores,
    { provide: ContentoresRepository, useClass: ContentoresPrismaRepository },
    {
      provide: JANELA_SEM_COMUNICACAO,
      useFactory: () =>
        lerJanelaSemComunicacao(process.env.SEM_COMUNICACAO_MIN),
    },
    VerificacaoSensores,
    { provide: SensoresRepository, useClass: SensoresPrismaRepository },
    TemporizadorSensores,
  ],
})
export class MonitorizacaoModule {}
