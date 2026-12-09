import { Controller, Get, Optional } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  HealthIndicatorFunction,
  HealthIndicatorService,
} from '@nestjs/terminus';
import { Public } from './auth/decorators';
import { EstadoMqtt } from './estado-mqtt';
import { PrismaService } from './prisma/prisma.service';

// A hanging dependency answers 503 instead of hanging the probe.
const TIMEOUT_VERIFICACAO_MS = 2_000;

// On SIGTERM ready answers 503 and the app keeps serving this long while Kubernetes stops routing to it.
export const ESPERA_ENCERRAMENTO_MS = 5_000;

// Kubernetes probes (KAN-74). /health stays as an alias of live for compose and older callers.
@Public()
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly indicadores: HealthIndicatorService,
    private readonly mqtt: EstadoMqtt,
    // Absent in experience, which has no database.
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  // Liveness checks nothing external: a dependency outage must not restart the pod.
  // Not a terminus check, which answers 503 to every check once shutdown starts: only ready should flip.
  @Get(['', 'live'])
  live() {
    return { status: 'ok' };
  }

  // Readiness checks only this service's own dependencies, never another of our services.
  @Get('ready')
  @HealthCheck()
  ready() {
    const verificacoes: HealthIndicatorFunction[] = [
      () => this.verificarMqtt(),
    ];
    const prisma = this.prisma;
    if (prisma) verificacoes.push(() => this.verificarPostgres(prisma));
    return this.health.check(verificacoes);
  }

  // Logs in as this service's own DB user, which only has a password once the migrate Job ran (KAN-85).
  private async verificarPostgres(prisma: PrismaService) {
    const indicador = this.indicadores.check('postgres');
    try {
      await comTimeout(prisma.$queryRaw`SELECT 1`, TIMEOUT_VERIFICACAO_MS);
      return indicador.up();
    } catch (erro) {
      return indicador.down({ erro: String(erro) });
    }
  }

  private verificarMqtt() {
    const indicador = this.indicadores.check('mqtt');
    return this.mqtt.ligado() ? indicador.up() : indicador.down();
  }
}

async function comTimeout<T>(promessa: Promise<T>, ms: number): Promise<T> {
  let temporizador: NodeJS.Timeout | undefined;
  const expirado = new Promise<never>((_, rejeitar) => {
    temporizador = setTimeout(
      () => rejeitar(new Error(`Sem resposta em ${ms} ms`)),
      ms,
    );
  });
  try {
    return await Promise.race([promessa, expirado]);
  } finally {
    clearTimeout(temporizador);
  }
}
