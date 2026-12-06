import { Module } from '@nestjs/common';
import { HealthController } from '../health.controller';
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
  imports: [PrismaModule],
  controllers: [HealthController, LeiturasController],
  providers: [
    IngestaoLeituras,
    MqttService,
    { provide: Publicador, useExisting: MqttService },
    { provide: LeiturasRepository, useClass: LeiturasPrismaRepository },
    ProcessamentoRecolhas,
    { provide: RecolhasRepository, useClass: RecolhasPrismaRepository },
  ],
})
export class MonitorizacaoModule {}
