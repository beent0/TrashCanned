import { Module, OnModuleInit } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { getJwtSecret, validarSegredosAuth } from './auth.types';
import { JwtAuthGuard } from './jwt-auth.guard';
import { LoginRateLimiter } from './login-rate-limiter';
import { ParceiroApiKeyGuard } from './parceiro-api-key.guard';
import { RolesGuard } from './roles.guard';
import { ServiceAuthGuard } from './service-auth.guard';
import { UtilizadorAtivoService } from './utilizador-ativo.service';

@Module({
  imports: [
    JwtModule.registerAsync({
      useFactory: () => {
        validarSegredosAuth();
        return {
          secret: getJwtSecret(),
          signOptions: { expiresIn: 3600 },
        };
      },
    }),
  ],
  providers: [
    JwtAuthGuard,
    RolesGuard,
    ServiceAuthGuard,
    ParceiroApiKeyGuard,
    LoginRateLimiter,
    UtilizadorAtivoService,
  ],
  exports: [
    JwtModule,
    JwtAuthGuard,
    RolesGuard,
    ServiceAuthGuard,
    ParceiroApiKeyGuard,
    LoginRateLimiter,
    UtilizadorAtivoService,
  ],
})
export class AuthModule implements OnModuleInit {
  onModuleInit(): void {
    validarSegredosAuth();
  }
}

