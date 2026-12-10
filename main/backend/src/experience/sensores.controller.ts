import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { TOKEN_INVALIDO, type JwtUserPayload } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/decorators';
import type {
  CalibracaoInputDto,
  SensorCreateDto,
  SensorPatchDto,
} from '../core/inventario.types';
import { ExperienceInventarioService } from './experience-inventario.service';

@Controller('exp/sensores')
export class ExperienceSensoresController {
  constructor(private readonly inventario: ExperienceInventarioService) {}

  @Roles(Role.ADMIN, Role.TECNICO)
  @Get()
  listar(
    @Query('estado') estado?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.inventario.listarSensores({ estado, page, limit });
  }

  @Roles(Role.ADMIN)
  @Post()
  criar(@Body() body: Partial<SensorCreateDto>) {
    return this.inventario.criarSensor(body);
  }

  @Roles(Role.ADMIN, Role.TECNICO)
  @Get(':sensorId')
  obter(@Param('sensorId') sensorId: string) {
    return this.inventario.obterSensor(sensorId);
  }

  @Roles(Role.ADMIN, Role.TECNICO)
  @Patch(':sensorId')
  atualizar(
    @Param('sensorId') sensorId: string,
    @Body() body: Partial<SensorPatchDto>,
    @CurrentUser() user?: JwtUserPayload,
  ) {
    if (
      user?.role === Role.TECNICO &&
      body &&
      typeof body === 'object' &&
      body.contentor_id !== undefined
    ) {
      throw new ForbiddenException(
        'Apenas administradores podem alterar a associação de um sensor a um contentor.',
      );
    }
    return this.inventario.atualizarSensor(sensorId, body);
  }

  @Roles(Role.ADMIN, Role.TECNICO)
  @Get(':sensorId/calibracoes')
  listarCalibracoes(@Param('sensorId') sensorId: string) {
    return this.inventario.listarCalibracoes(sensorId);
  }

  @Roles(Role.TECNICO)
  @Post(':sensorId/calibracoes')
  criarCalibracao(
    @Param('sensorId') sensorId: string,
    @Body() body: Partial<CalibracaoInputDto>,
    @CurrentUser() user: JwtUserPayload | undefined,
  ) {
    if (!user) {
      throw new UnauthorizedException(TOKEN_INVALIDO);
    }
    // tecnico_id always comes from the JWT; a body value is ignored.
    return this.inventario.criarCalibracao(sensorId, {
      ...body,
      tecnico_id: user.sub,
    });
  }

  @Roles(Role.ADMIN)
  @Delete(':sensorId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remover(@Param('sensorId') sensorId: string): Promise<void> {
    await this.inventario.removerSensor(sensorId);
  }
}
