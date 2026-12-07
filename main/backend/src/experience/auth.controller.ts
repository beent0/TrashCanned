import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import type { Request } from 'express';
import { JwtUserPayload, LoginDto } from '../auth/auth.types';
import { CurrentUser, Public, Roles } from '../auth/decorators';
import { ExperienceAuthService } from './auth.service';


@Controller('exp')
export class ExperienceAuthController {
  constructor(private readonly authService: ExperienceAuthService) {}

  @Public()
  @Post('auth/login')
  @HttpCode(HttpStatus.OK)
  login(@Body() body: Partial<LoginDto>, @Req() req: Request) {
    const ip = req.ip ?? req.socket?.remoteAddress ?? 'unknown';
    return this.authService.login(body, ip);
  }

  @Roles(Role.ADMIN, Role.SUPERVISOR, Role.OPERADOR, Role.TECNICO)
  @Get('me')
  me(@CurrentUser() user: JwtUserPayload | undefined) {
    if (!user) {
      throw new UnauthorizedException('Token em falta, expirado ou inválido.');
    }
    return this.authService.obterPerfil(user.sub);
  }
}
