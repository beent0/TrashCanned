import { Module } from '@nestjs/common';
import { MonitorizacaoContentoresController } from './monitorizacao-contentores.controller';
import { APP_GUARD } from '@nestjs/core';
import { AuthModule } from '../auth/auth.module';
import { ServiceAuthGuard } from '../auth/service-auth.guard';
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

// Monitorização e Alertas: leituras MQTT, limiares, alertas, sensores sem comunicação.
@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [HealthController, LeiturasController, ContentoresController],
  providers: [
    { provide: APP_GUARD, useClass: ServiceAuthGuard },
    IngestaoLeituras,
    MqttService,
    { provide: Publicador, useExisting: MqttService },
    { provide: LeiturasRepository, useClass: LeiturasPrismaRepository },
    ProcessamentoRecolhas,
    { provide: RecolhasRepository, useClass: RecolhasPrismaRepository },
    { provide: APP_GUARD, useClass: ServiceAuthGuard },
  ],
})
export class MonitorizacaoModule {}
