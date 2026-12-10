import { Controller, Get, Optional } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  HealthIndicatorFunction,
  HealthIndicatorService,
} from '@nestjs/terminus';
import { Public } from './auth/decorators';
import { EstadoMqtt } from './estado-mqtt';
import { servicoAtual } from './servicos-internos';
import { VerificacaoBaseDados } from './prisma/verificacao-base-dados';

// Kubernetes probes (KAN-74). /health stays as an alias of live for compose and older callers.
@Public()
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly indicadores: HealthIndicatorService,
    private readonly mqtt: EstadoMqtt,
    // Absent in experience, which has no database.
    @Optional() private readonly baseDados?: VerificacaoBaseDados,
  ) {}

  // Liveness checks nothing external: a dependency outage must not restart the pod.
  // Not a terminus check, which answers 503 to every check once shutdown starts: only ready should flip.
  @Get(['', 'live'])
  live() {
    return { status: 'ok', service: servicoAtual() };
  }

  // Readiness checks only this service's own dependencies, never another of our services.
  @Get('ready')
  @HealthCheck()
  ready() {
    const verificacoes: HealthIndicatorFunction[] = [
      () => this.verificarMqtt(),
    ];
    const baseDados = this.baseDados;
    if (baseDados) verificacoes.push(() => this.verificarPostgres(baseDados));
    return this.health.check(verificacoes);
  }

  private async verificarPostgres(baseDados: VerificacaoBaseDados) {
    const indicador = this.indicadores.check('postgres');
    try {
      await baseDados.verificar();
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
