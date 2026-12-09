import { Controller, Get } from '@nestjs/common';
import { Public } from '../auth/decorators';

// Runtime switches the frontend reads before login. Same image everywhere; the deployment sets the env (KAN-72).
@Public()
@Controller('exp/config')
export class ConfigController {
  @Get()
  config() {
    return { simulador_operador: process.env.SIMULADOR_OPERADOR === 'true' };
  }
}
