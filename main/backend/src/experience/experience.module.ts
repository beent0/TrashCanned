import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { APP_GUARD } from '@nestjs/core';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'path';
import { AuthModule } from '../auth/auth.module';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { EstadoMqtt } from '../estado-mqtt';
import { ESPERA_ENCERRAMENTO_MS } from '../encerramento';
import { HealthController } from '../health.controller';
import { AlertasController } from './alertas.controller';
import { ExperienceAuthController } from './auth.controller';
import { ExperienceAuthService } from './auth.service';
import { ContentoresController } from './contentores.controller';
import { ExperienceInventarioService } from './experience-inventario.service';
import { ExperienceRotasController } from './rotas.controller';
import { ExperienceSensoresController } from './sensores.controller';
import { EventosGateway } from './eventos.gateway';
import { EventosMqttService } from './eventos-mqtt.service';
import { ParceiroController } from './parceiro.controller';
import { ExperienceUtilizadoresController } from './utilizadores.controller';
import { ExperienceUtilizadoresService } from './experience-utilizadores.service';

// Web Experience API + WebSocket gateway; also serves the React build (copied to /app/public in the image).
@Module({
  imports: [
    TerminusModule.forRoot({
      gracefulShutdownTimeoutMs: ESPERA_ENCERRAMENTO_MS,
    }),
    AuthModule,
    ServeStaticModule.forRoot({
      rootPath: join(__dirname, '..', '..', 'public'),
      exclude: ['/api/{*path}', '/ws/{*path}'],
    }),
  ],
  controllers: [
    HealthController,
    AlertasController,
    ContentoresController,
    ExperienceSensoresController,
    ExperienceAuthController,
    ExperienceRotasController,
    ExperienceUtilizadoresController,
    ParceiroController,
  ],
  providers: [
    ExperienceAuthService,
    ExperienceInventarioService,
    EventosGateway,
    EventosMqttService,
    { provide: EstadoMqtt, useExisting: EventosMqttService },
    ExperienceUtilizadoresService,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class ExperienceModule {}
