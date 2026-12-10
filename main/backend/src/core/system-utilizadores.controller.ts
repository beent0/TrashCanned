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
import { SystemUtilizadoresService } from './system-utilizadores.service';
import {
  EmpresaCreateDto,
  UtilizadorCreateDto,
  UtilizadorPatchDto,
} from './utilizadores.types';

function parseAtorId(header?: string): number | undefined {
  if (!header) return undefined;
  const n = Number(header);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

@Controller('system')
export class SystemUtilizadoresController {
  constructor(private readonly utilizadores: SystemUtilizadoresService) {}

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
    @Headers('x-actor-id') actorHeader?: string,
  ) {
    return this.utilizadores.criarUtilizador(body, parseAtorId(actorHeader));
  }

  @Patch('utilizadores/:utilizadorId')
  atualizarUtilizador(
    @Param('utilizadorId', ParseIntPipe) utilizadorId: number,
    @Body() body: Partial<UtilizadorPatchDto>,
    @Headers('x-actor-id') actorHeader?: string,
  ) {
    return this.utilizadores.atualizarUtilizador(
      utilizadorId,
      body,
      parseAtorId(actorHeader),
    );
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
