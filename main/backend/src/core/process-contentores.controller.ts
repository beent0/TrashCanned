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
import type { ContentorCreateDto, ContentorPatchDto } from './inventario.types';
import { ProcessInventarioService } from './process-inventario.service';

@Controller('process/contentores')
export class ProcessContentoresController {
  constructor(private readonly inventario: ProcessInventarioService) {}

  @Get()
  listar(
    @Query('zona') zona?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.inventario.listarContentores({ zona, page, limit });
  }

  @Post()
  criar(@Body() body: Partial<ContentorCreateDto>) {
    return this.inventario.criarContentor(body);
  }

  @Get(':contentorId')
  obter(@Param('contentorId') contentorId: string) {
    return this.inventario.obterContentor(contentorId);
  }

  @Patch(':contentorId')
  atualizar(
    @Param('contentorId') contentorId: string,
    @Body() body: Partial<ContentorPatchDto>,
  ) {
    return this.inventario.atualizarContentor(contentorId, body);
  }

  @Get(':contentorId/dependencias')
  dependencias(@Param('contentorId') contentorId: string) {
    return this.inventario.obterDependenciasContentor(contentorId);
  }

  @Delete(':contentorId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remover(@Param('contentorId') contentorId: string): Promise<void> {
    await this.inventario.removerContentor(contentorId);
  }
}
