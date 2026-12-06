import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import { LoginDto } from '../auth/auth.types';
import { Public } from '../auth/decorators';
import { CoreAuthService } from './auth.service';

@Controller('process')
export class CoreAuthController {
  constructor(private readonly authService: CoreAuthService) {}

  @Public()
  @Post('auth/login')
  @HttpCode(HttpStatus.OK)
  login(@Body() body: Partial<LoginDto>) {
    return this.authService.login(body);
  }

  @Get('utilizadores/:utilizadorId')
  obterUtilizador(@Param('utilizadorId', ParseIntPipe) utilizadorId: number) {
    return this.authService.obterUtilizador(utilizadorId);
  }
}
