import { Controller, Get, Optional } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  HealthIndicatorFunction,
  HealthIndicatorService,
} from '@nestjs/terminus';
import { Public } from './auth/decorators';
import { comTimeout } from './com-timeout';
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

  // The SELECT 1 still running, if any.
  private consultaPendente?: Promise<unknown>;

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
    // The timeout does not cancel the query, which keeps its pool connection: while one hangs, the next
    // probes answer down at once instead of tying up another connection each.
    if (this.consultaPendente) {
      return indicador.down({
        erro: 'Verificação anterior ainda sem resposta',
      });
    }
    // A plain promise, so the Prisma thenable is subscribed to (and the query sent) exactly once.
    const consulta = Promise.resolve(prisma.$queryRaw`SELECT 1`);
    this.consultaPendente = consulta;
    void consulta.then(
      () => (this.consultaPendente = undefined),
      () => (this.consultaPendente = undefined),
    );
    try {
      await comTimeout(consulta, TIMEOUT_VERIFICACAO_MS);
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
