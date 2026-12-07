import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { getJwtSecret } from './auth.types';
import { JwtAuthGuard } from './jwt-auth.guard';
import { LoginRateLimiter } from './login-rate-limiter';
import { RolesGuard } from './roles.guard';
import { ServiceAuthGuard } from './service-auth.guard';

@Module({
  imports: [
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: 3600 },
    }),
  ],
  providers: [JwtAuthGuard, RolesGuard, ServiceAuthGuard, LoginRateLimiter],
  exports: [
    JwtModule,
    JwtAuthGuard,
    RolesGuard,
    ServiceAuthGuard,
    LoginRateLimiter,
  ],
})
export class AuthModule {}
