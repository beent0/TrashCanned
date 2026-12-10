import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import type {
  CalibracaoCreateDto,
  SensorCreateDto,
  SensorPatchDto,
} from './inventario.types';
import { ProcessInventarioService } from './process-inventario.service';

@Controller('process/sensores')
export class ProcessSensoresController {
  constructor(private readonly inventario: ProcessInventarioService) {}

  @Get()
  listar(
    @Query('estado') estado?: string,
    @Query('contentor_id') contentorId?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.inventario.listarSensores({
      estado,
      contentor_id: contentorId,
      page,
      limit,
    });
  }

  @Post()
  criar(@Body() body: Partial<SensorCreateDto>) {
    return this.inventario.criarSensor(body);
  }

  @Get(':sensorId')
  obter(@Param('sensorId') sensorId: string) {
    return this.inventario.obterSensor(sensorId);
  }

  @Patch(':sensorId')
  atualizar(
    @Param('sensorId') sensorId: string,
    @Body() body: Partial<SensorPatchDto>,
  ) {
    return this.inventario.atualizarSensor(sensorId, body);
  }

  @Get(':sensorId/calibracoes')
  listarCalibracoes(@Param('sensorId') sensorId: string) {
    return this.inventario.listarCalibracoes(sensorId);
  }

  @Post(':sensorId/calibracoes')
  criarCalibracao(
    @Param('sensorId') sensorId: string,
    @Body() body: Partial<CalibracaoCreateDto>,
  ) {
    return this.inventario.criarCalibracao(sensorId, body);
  }

  @Delete(':sensorId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remover(@Param('sensorId') sensorId: string): Promise<void> {
    await this.inventario.removerSensor(sensorId);
  }
}
