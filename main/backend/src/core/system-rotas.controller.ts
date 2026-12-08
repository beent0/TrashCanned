import { Body, Controller, Get, Post } from '@nestjs/common';
import { RotaCreateDto, RotaDto } from './rotas.types';
import { SystemRotasService } from './system-rotas.service';

// Write side only (KAN-28); listing and reading routes come with KAN-87.
@Controller('system/rotas')
export class SystemRotasController {
  constructor(private readonly rotas: SystemRotasService) {}

  @Get('contentores-pendentes')
  contentoresPendentes(): Promise<string[]> {
    return this.rotas.contentoresPendentes();
  }

  @Post()
  gravar(@Body() body: Partial<RotaCreateDto>): Promise<RotaDto> {
    return this.rotas.gravar(body);
  }
}
