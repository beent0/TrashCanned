import { Controller, Get } from '@nestjs/common';

@Controller('contentores')
export class ContentoresController {
  @Get()
  async listar() {
    const coreUrl = process.env.CORE_URL ?? 'http://localhost:3000';
    const resposta = await fetch(`${coreUrl}/api/v1/contentores`);
    return (await resposta.json()) as unknown;
  }
}
