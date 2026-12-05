import { Module } from '@nestjs/common';
import { HealthController } from '../health.controller';
import { PrismaModule } from '../prisma/prisma.module';

// Monitorização e Alertas: leituras MQTT, limiares, alertas, sensores sem comunicação.
@Module({
  imports: [PrismaModule],
  controllers: [HealthController],
})
export class MonitorizacaoModule {}
