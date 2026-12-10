import {
  BadGatewayException,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { getInternalServiceToken } from '../auth/auth.types';
import { CoreMqttService } from './core-mqtt.service';
import {
  CalibracaoCreateDto,
  CalibracaoDto,
  ContentorAtualizadoEvento,
  ContentorCreateDto,
  ContentorDependenciasDto,
  ContentorDto,
  ContentorPatchDto,
  PaginaDto,
  SensorCreateDto,
  SensorDto,
  SensorPatchDto,
} from './inventario.types';

interface ErrorPayload {
  message?: string | string[];
}

type CamposSensor = Pick<
  ContentorAtualizadoEvento,
  'sensor_id' | 'sensor_associado_em' | 'correcao_pp'
>;
const SEM_SENSOR: CamposSensor = { sensor_id: null, sensor_associado_em: null };

@Injectable()
export class ProcessInventarioService {
  private readonly logger = new Logger(ProcessInventarioService.name);

  constructor(private readonly mqtt: CoreMqttService) {}

  private getSystemBaseUrl(): string {
    if (process.env.SYSTEM_URL) {
      return process.env.SYSTEM_URL;
    }
    if (process.env.CORE_URL) {
      return process.env.CORE_URL;
    }
    const port = process.env.PORT ?? '3000';
    return `http://127.0.0.1:${port}`;
  }

  private async callSystem<T>(path: string, init?: RequestInit): Promise<T> {
    let resposta: Response;
    try {
      resposta = await fetch(
        `${this.getSystemBaseUrl()}/api/v1/system${path}`,
        {
          ...init,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${getInternalServiceToken()}`,
            ...(init?.headers ?? {}),
          },
        },
      );
    } catch {
      throw new BadGatewayException('System API de inventário indisponível.');
    }

    if (resposta.status === 204) {
      return undefined as T;
    }

    const dados = (await resposta.json().catch(() => ({}))) as T | ErrorPayload;

    if (!resposta.ok) {
      const message =
        typeof dados === 'object' &&
        dados !== null &&
        'message' in dados &&
        dados.message
          ? dados.message
          : 'Erro na System API de inventário.';
      throw new HttpException(message, resposta.status);
    }

    return dados as T;
  }

  // =========================================================================
  // CONTENTORES
  // =========================================================================

  listarContentores(filtros: {
    zona?: string;
    page?: string;
    limit?: string;
  }): Promise<PaginaDto<ContentorDto>> {
    const params = new URLSearchParams();
    if (filtros.zona !== undefined) params.set('zona', filtros.zona);
    if (filtros.page !== undefined) params.set('page', filtros.page);
    if (filtros.limit !== undefined) params.set('limit', filtros.limit);
    const qs = params.toString();
    return this.callSystem<PaginaDto<ContentorDto>>(
      `/contentores${qs ? `?${qs}` : ''}`,
    );
  }

  obterContentor(id: string): Promise<ContentorDto> {
    return this.callSystem<ContentorDto>(
      `/contentores/${encodeURIComponent(id)}`,
    );
  }

  async criarContentor(
    body: Partial<ContentorCreateDto>,
  ): Promise<ContentorDto> {
    const criado = await this.callSystem<ContentorDto>('/contentores', {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
    });

    await this.mqtt.publicarContentorAtualizado({
      op: 'CRIADO',
      contentor_id: criado.id,
      contentor: criado,
      ...(await this.camposSensor(criado.sensor_id)),
    });

    return criado;
  }

  async atualizarContentor(
    id: string,
    body: Partial<ContentorPatchDto>,
  ): Promise<ContentorDto> {
    const atualizado = await this.callSystem<ContentorDto>(
      `/contentores/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(body ?? {}),
      },
    );

    await this.mqtt.publicarContentorAtualizado({
      op: 'ALTERADO',
      contentor_id: atualizado.id,
      contentor: atualizado,
      ...(await this.camposSensor(atualizado.sensor_id)),
    });

    return atualizado;
  }

  obterDependenciasContentor(id: string): Promise<ContentorDependenciasDto> {
    return this.callSystem<ContentorDependenciasDto>(
      `/contentores/${encodeURIComponent(id)}/dependencias`,
    );
  }

  async removerContentor(id: string): Promise<void> {
    await this.callSystem<void>(`/contentores/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });

    await this.mqtt.publicarContentorAtualizado({
      op: 'REMOVIDO',
      contentor_id: id,
    });
  }

  // =========================================================================
  // SENSORES
  // =========================================================================

  listarSensores(filtros: {
    estado?: string;
    contentor_id?: string;
    page?: string;
    limit?: string;
  }): Promise<PaginaDto<SensorDto>> {
    const params = new URLSearchParams();
    if (filtros.estado !== undefined) params.set('estado', filtros.estado);
    if (filtros.contentor_id !== undefined) {
      params.set('contentor_id', filtros.contentor_id);
    }
    if (filtros.page !== undefined) params.set('page', filtros.page);
    if (filtros.limit !== undefined) params.set('limit', filtros.limit);
    const qs = params.toString();
    return this.callSystem<PaginaDto<SensorDto>>(
      `/sensores${qs ? `?${qs}` : ''}`,
    );
  }

  obterSensor(id: string): Promise<SensorDto> {
    return this.callSystem<SensorDto>(`/sensores/${encodeURIComponent(id)}`);
  }

  async criarSensor(body: Partial<SensorCreateDto>): Promise<SensorDto> {
    const criado = await this.callSystem<SensorDto>('/sensores', {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
    });

    const mqttPassword = this.mqtt.gerarPasswordSensor();
    try {
      await this.mqtt.registarClienteSensor(criado.id, mqttPassword);
    } catch (err) {
      this.logger.error(
        JSON.stringify({
          evento: 'rollback_sensor_dynsec',
          sensor_id: criado.id,
          erro: err instanceof Error ? err.message : String(err),
        }),
      );
      await this.callSystem<void>(
        `/sensores/${encodeURIComponent(criado.id)}`,
        { method: 'DELETE' },
      ).catch(() => undefined);
      throw new BadGatewayException(
        'Não foi possível registar as credenciais MQTT do sensor no broker.',
      );
    }

    if (criado.contentor_id) {
      // A new sensor has no calibration: no read that could fail after the one-time mqtt_password.
      await this.publicarEstadoContentor(criado.contentor_id, {
        sensor_id: criado.id,
        sensor_associado_em: criado.associado_em,
        correcao_pp: 0,
      });
    }

    return {
      ...criado,
      mqtt_password: mqttPassword,
    };
  }

  async atualizarSensor(
    id: string,
    body: Partial<SensorPatchDto>,
  ): Promise<SensorDto> {
    const anterior = await this.obterSensor(id);
    const atualizado = await this.callSystem<SensorDto>(
      `/sensores/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(body ?? {}),
      },
    );

    if (
      anterior.contentor_id &&
      anterior.contentor_id !== atualizado.contentor_id
    ) {
      await this.publicarEstadoContentor(anterior.contentor_id);
    }

    if (atualizado.contentor_id) {
      await this.publicarEstadoContentor(
        atualizado.contentor_id,
        await this.camposSensor(atualizado.id, atualizado.associado_em),
      );
    }

    return atualizado;
  }

  listarCalibracoes(id: string): Promise<CalibracaoDto[]> {
    return this.callSystem<CalibracaoDto[]>(
      `/sensores/${encodeURIComponent(id)}/calibracoes`,
    );
  }

  async criarCalibracao(
    id: string,
    body: Partial<CalibracaoCreateDto>,
  ): Promise<CalibracaoDto> {
    const calibracao = await this.callSystem<CalibracaoDto>(
      `/sensores/${encodeURIComponent(id)}/calibracoes`,
      {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      },
    );

    // The calibration is already saved: a failed publish is logged, not returned, so a retry never duplicates it.
    try {
      const { contentor_id } = await this.obterSensor(id);
      if (contentor_id) {
        // No op or contentor: Monitorização only applies the correction.
        await this.mqtt.publicarContentorAtualizado({
          contentor_id,
          sensor_id: id,
          correcao_pp: calibracao.correcao_pp,
        });
      }
    } catch (err) {
      this.logger.error(
        JSON.stringify({
          evento: 'calibracao_nao_publicada',
          sensor_id: id,
          calibracao_id: calibracao.id,
          erro: err instanceof Error ? err.message : String(err),
        }),
      );
    }

    return calibracao;
  }

  async removerSensor(id: string): Promise<void> {
    const anterior = await this.obterSensor(id);

    // Revoke before deleting: if it fails nothing has changed and the request
    // can be retried; revoking a client that no longer exists counts as
    // success (KAN-99).
    try {
      await this.mqtt.revogarClienteSensor(id);
    } catch (err) {
      this.logger.error(
        JSON.stringify({
          evento: 'erro_revogar_dynsec',
          sensor_id: id,
          erro: err instanceof Error ? err.message : String(err),
        }),
      );
      throw new BadGatewayException(
        'Falhou a revogação das credenciais no broker MQTT; o sensor não foi removido.',
      );
    }

    await this.callSystem<void>(`/sensores/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });

    if (!anterior.contentor_id) {
      return;
    }
    try {
      await this.publicarEstadoContentor(anterior.contentor_id);
    } catch (err) {
      this.logger.error(
        JSON.stringify({
          evento: 'erro_publicar_contentor',
          sensor_id: id,
          contentor_id: anterior.contentor_id,
          erro: err instanceof Error ? err.message : String(err),
        }),
      );
      throw new BadGatewayException(
        'Sensor removido, mas falhou a atualização do contentor na monitorização.',
      );
    }
  }

  private async publicarEstadoContentor(
    contentorId: string,
    sensor: CamposSensor = SEM_SENSOR,
  ): Promise<void> {
    const contentor = await this.obterContentor(contentorId);
    await this.mqtt.publicarContentorAtualizado({
      op: 'ALTERADO',
      contentor_id: contentor.id,
      contentor,
      ...sensor,
    });
  }

  // Sensor part of a contentor event. A sensor brings its latest calibration's correction
  // (System lists newest first; 0 if never calibrated), so Monitorização never resets it (KAN-108).
  private async camposSensor(
    sensorId: string | null,
    // undefined: read it from System (contentor paths); null or a date: already known.
    associadoEm?: string | null,
  ): Promise<CamposSensor> {
    if (!sensorId) return SEM_SENSOR;
    const [ultima] = await this.listarCalibracoes(sensorId);
    return {
      sensor_id: sensorId,
      sensor_associado_em:
        associadoEm !== undefined
          ? associadoEm
          : (await this.obterSensor(sensorId)).associado_em,
      correcao_pp: ultima?.correcao_pp ?? 0,
    };
  }
}
