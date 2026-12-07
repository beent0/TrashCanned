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
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators';
import type {
  ContentorCreateDto,
  ContentorPatchDto,
} from '../core/inventario.types';
import { ExperienceInventarioService } from './experience-inventario.service';

@Controller('exp/contentores')
export class ContentoresController {
  constructor(private readonly inventario: ExperienceInventarioService) {}

  @Roles(Role.ADMIN, Role.SUPERVISOR, Role.OPERADOR, Role.TECNICO)
  @Get()
  listar(
    @Query('zona') zona?: string,
    @Query('estado') estado?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.inventario.listarContentores({ zona, estado, page, limit });
  }

  @Roles(Role.ADMIN)
  @Post()
  criar(@Body() body: Partial<ContentorCreateDto>) {
    return this.inventario.criarContentor(body);
  }

  @Roles(Role.ADMIN, Role.SUPERVISOR, Role.OPERADOR, Role.TECNICO)
  @Get(':contentorId')
  obter(@Param('contentorId') contentorId: string) {
    return this.inventario.obterContentor(contentorId);
  }

  @Roles(Role.ADMIN)
  @Patch(':contentorId')
  atualizar(
    @Param('contentorId') contentorId: string,
    @Body() body: Partial<ContentorPatchDto>,
  ) {
    return this.inventario.atualizarContentor(contentorId, body);
  }

  @Roles(Role.ADMIN)
  @Get(':contentorId/dependencias')
  dependencias(@Param('contentorId') contentorId: string) {
    return this.inventario.obterDependenciasContentor(contentorId);
  }

  @Roles(Role.ADMIN)
  @Delete(':contentorId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remover(@Param('contentorId') contentorId: string): Promise<void> {
    await this.inventario.removerContentor(contentorId);
  }

  @Roles(Role.ADMIN, Role.SUPERVISOR, Role.TECNICO)
  @Get(':contentorId/leituras')
  leituras(
    @Param('contentorId') contentorId: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.inventario.listarLeiturasContentor(contentorId, {
      page,
      limit,
    });
  }
}
