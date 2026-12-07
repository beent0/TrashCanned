import {
  ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import {
  AuthenticatedRequest,
  getInternalServiceToken,
  getJwtSecret,
} from './auth.types';
import { JwtAuthGuard } from './jwt-auth.guard';
import { LoginRateLimiter } from './login-rate-limiter';
import { RolesGuard } from './roles.guard';
import { ServiceAuthGuard } from './service-auth.guard';

function mockContext(req: Partial<AuthenticatedRequest>): ExecutionContext {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => req,
    }),
  } as unknown as ExecutionContext;
}

describe('Auth Guards & RateLimiter', () => {
  describe('JwtAuthGuard', () => {
    const jwtService = new JwtService({ secret: getJwtSecret() });

    it('permite rotas marcadas como @Public()', async () => {
      const reflector = {
        getAllAndOverride: jest.fn().mockReturnValue(true),
      } as unknown as Reflector;
      const guard = new JwtAuthGuard(jwtService, reflector);

      await expect(
        guard.canActivate(mockContext({ headers: {} })),
      ).resolves.toBe(true);
    });

    it('aceita Bearer JWT válido e preenche req.user', async () => {
      const reflector = {
        getAllAndOverride: jest.fn().mockReturnValue(false),
      } as unknown as Reflector;
      const guard = new JwtAuthGuard(jwtService, reflector);
      const token = await jwtService.signAsync({
        sub: 1,
        email: 'admin@trashcanned.pt',
        role: Role.ADMIN,
      });
      const req: Partial<AuthenticatedRequest> = {
        headers: { authorization: `Bearer ${token}` },
      };

      await expect(guard.canActivate(mockContext(req))).resolves.toBe(true);
      expect(req.user).toMatchObject({
        sub: 1,
        email: 'admin@trashcanned.pt',
        role: Role.ADMIN,
      });
    });

    it('rejeita token em falta ou inválido com 401', async () => {
      const reflector = {
        getAllAndOverride: jest.fn().mockReturnValue(false),
      } as unknown as Reflector;
      const guard = new JwtAuthGuard(jwtService, reflector);

      await expect(
        guard.canActivate(mockContext({ headers: {} })),
      ).rejects.toThrow(UnauthorizedException);
      await expect(
        guard.canActivate(
          mockContext({ headers: { authorization: 'Bearer invalido' } }),
        ),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('RolesGuard', () => {
    it('permite quando o utilizador tem um dos perfis exigidos', () => {
      const reflector = {
        getAllAndOverride: jest
          .fn()
          .mockReturnValue([Role.ADMIN, Role.TECNICO]),
      } as unknown as Reflector;
      const guard = new RolesGuard(reflector);

      expect(
        guard.canActivate(
          mockContext({
            user: {
              sub: 4,
              email: 'tecnico@trashcanned.pt',
              role: Role.TECNICO,
            },
          }),
        ),
      ).toBe(true);
    });

    it('rejeita com 403 quando o perfil não tem acesso', () => {
      const reflector = {
        getAllAndOverride: jest.fn().mockReturnValue([Role.ADMIN]),
      } as unknown as Reflector;
      const guard = new RolesGuard(reflector);

      expect(() =>
        guard.canActivate(
          mockContext({
            user: {
              sub: 3,
              email: 'operador@trashcanned.pt',
              role: Role.OPERADOR,
            },
          }),
        ),
      ).toThrow(ForbiddenException);
    });
  });

  describe('ServiceAuthGuard', () => {
    it('aceita o token de serviço interno e rejeita tokens inválidos', () => {
      const reflector = {
        getAllAndOverride: jest.fn().mockReturnValue(false),
      } as unknown as Reflector;
      const guard = new ServiceAuthGuard(reflector);

      expect(
        guard.canActivate(
          mockContext({
            headers: { authorization: `Bearer ${getInternalServiceToken()}` },
          }),
        ),
      ).toBe(true);

      expect(() =>
        guard.canActivate(
          mockContext({ headers: { authorization: 'Bearer errado' } }),
        ),
      ).toThrow(UnauthorizedException);
    });
  });

  describe('LoginRateLimiter', () => {
    it('bloqueia à 6.ª tentativa após 5 falhas numa janela de 60s e limpa no reset', () => {
      const limiter = new LoginRateLimiter();
      const base = 1_700_000_000_000;

      for (let i = 0; i < 5; i++) {
        limiter.check('10.0.0.1', base + i * 1000);
        limiter.recordFailure('10.0.0.1', base + i * 1000);
      }

      try {
        limiter.check('10.0.0.1', base + 10_000);
        fail('Deveria lançar 429');
      } catch (err) {
        expect(err).toBeInstanceOf(HttpException);
        expect((err as HttpException).getStatus()).toBe(
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }

      limiter.reset('10.0.0.1');
      expect(() => limiter.check('10.0.0.1', base + 11_000)).not.toThrow();
    });
  });
});
