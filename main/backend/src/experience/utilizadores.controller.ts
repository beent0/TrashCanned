import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import type { JwtUserPayload } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/decorators';
import type {
  EmpresaCreateDto,
  UtilizadorCreateDto,
  UtilizadorPatchDto,
} from '../core/utilizadores.types';
import { ExperienceUtilizadoresService } from './experience-utilizadores.service';

@Controller('exp')
export class ExperienceUtilizadoresController {
  constructor(private readonly utilizadores: ExperienceUtilizadoresService) {}

  @Roles(Role.ADMIN, Role.SUPERVISOR)
  @Get('utilizadores')
  listarUtilizadores(
    @Query('role') role?: string,
    @Query('ativo') ativo?: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.utilizadores.listarUtilizadores({
      role,
      ativo,
      q,
      page,
      limit,
    });
  }

  @Roles(Role.ADMIN)
  @Post('utilizadores')
  criarUtilizador(
    @Body() body: Partial<UtilizadorCreateDto>,
    @CurrentUser() user?: JwtUserPayload,
  ) {
    return this.utilizadores.criarUtilizador(body, user?.sub);
  }

  @Roles(Role.ADMIN)
  @Patch('utilizadores/:utilizadorId')
  atualizarUtilizador(
    @Param('utilizadorId', ParseIntPipe) utilizadorId: number,
    @Body() body: Partial<UtilizadorPatchDto>,
    @CurrentUser() user?: JwtUserPayload,
  ) {
    return this.utilizadores.atualizarUtilizador(utilizadorId, body, user?.sub);
  }

  @Roles(Role.ADMIN)
  @Get('empresas')
  listarEmpresas() {
    return this.utilizadores.listarEmpresas();
  }

  @Roles(Role.ADMIN)
  @Post('empresas')
  criarEmpresa(@Body() body: Partial<EmpresaCreateDto>) {
    return this.utilizadores.criarEmpresa(body);
  }

  @Roles(Role.ADMIN)
  @Get('auditoria')
  listarAuditoria(@Query('limit') limit?: string) {
    return this.utilizadores.listarAuditoria(limit);
  }
}
