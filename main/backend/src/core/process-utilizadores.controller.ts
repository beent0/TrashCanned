import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ProcessUtilizadoresService } from './process-utilizadores.service';
import {
  EmpresaCreateDto,
  UtilizadorCreateDto,
  UtilizadorPatchDto,
} from './utilizadores.types';

@Controller('process')
export class ProcessUtilizadoresController {
  constructor(private readonly utilizadores: ProcessUtilizadoresService) {}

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

  @Get('utilizadores/:utilizadorId')
  obterUtilizador(@Param('utilizadorId', ParseIntPipe) utilizadorId: number) {
    return this.utilizadores.obterUtilizador(utilizadorId);
  }

  @Post('utilizadores')
  criarUtilizador(
    @Body() body: Partial<UtilizadorCreateDto>,
    @Headers('x-actor-id') actorId?: string,
  ) {
    return this.utilizadores.criarUtilizador(body, actorId);
  }

  @Patch('utilizadores/:utilizadorId')
  atualizarUtilizador(
    @Param('utilizadorId', ParseIntPipe) utilizadorId: number,
    @Body() body: Partial<UtilizadorPatchDto>,
    @Headers('x-actor-id') actorId?: string,
  ) {
    return this.utilizadores.atualizarUtilizador(utilizadorId, body, actorId);
  }

  @Get('empresas')
  listarEmpresas() {
    return this.utilizadores.listarEmpresas();
  }

  @Post('empresas')
  criarEmpresa(@Body() body: Partial<EmpresaCreateDto>) {
    return this.utilizadores.criarEmpresa(body);
  }

  @Get('auditoria')
  listarAuditoria(@Query('limit') limit?: string) {
    return this.utilizadores.listarAuditoria(limit);
  }
}
