import {
  BadGatewayException,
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
  TOKEN_INVALIDO,
} from './auth.types';
import { JwtAuthGuard } from './jwt-auth.guard';
import { LoginRateLimiter } from './login-rate-limiter';
import { RolesGuard } from './roles.guard';
import { ServiceAuthGuard } from './service-auth.guard';
import { UtilizadorAtivoService } from './utilizador-ativo.service';
import { validarSegredosAuth } from './auth.types';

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
  describe('UtilizadorAtivoService', () => {
    let fetchSpy: jest.SpyInstance;
    const ttlOriginal = process.env.UTILIZADOR_ATIVO_CACHE_TTL_MS;

    beforeEach(() => {
      fetchSpy = jest.spyOn(global, 'fetch');
    });

    afterEach(() => {
      fetchSpy.mockRestore();
      if (ttlOriginal === undefined) {
        delete process.env.UTILIZADOR_ATIVO_CACHE_TTL_MS;
      } else {
        process.env.UTILIZADOR_ATIVO_CACHE_TTL_MS = ttlOriginal;
      }
    });

    it('reutiliza cache dentro do TTL, reconsulta após expiração, trata 404 como false e atualiza via definirEstado', async () => {
      process.env.UTILIZADOR_ATIVO_CACHE_TTL_MS = '50';
      const service = new UtilizadorAtivoService();

      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 7, ativo: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      // Duas verificações dentro do TTL -> apenas 1 chamada HTTP ao core
      await expect(service.estaAtivo(7)).resolves.toBe(true);
      await expect(service.estaAtivo(7)).resolves.toBe(true);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // Aguarda expiração do TTL e reconsulta o core
      await new Promise((r) => setTimeout(r, 70));
      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 7, ativo: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      await expect(service.estaAtivo(7)).resolves.toBe(true);
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      // Atualização imediata via MQTT (definirEstado) invalida a cache sem novo fetch
      service.definirEstado(7, false);
      await expect(service.estaAtivo(7)).resolves.toBe(false);
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      // 404 Not Found é tratado como conta inativa (false)
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ message: 'Utilizador não encontrado.' }),
          {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      );
      await expect(service.estaAtivo(999)).resolves.toBe(false);
    });

    it('propaga erros transitórios (502/500) sem mascarar como conta desativada', async () => {
      const service = new UtilizadorAtivoService();

      fetchSpy.mockRejectedValueOnce(new TypeError('fetch failed'));
      await expect(service.estaAtivo(10)).rejects.toThrow(BadGatewayException);

      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'Erro interno' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      await expect(service.estaAtivo(11)).rejects.toThrow(HttpException);
    });
  });

  describe('JwtAuthGuard', () => {
    const jwtService = new JwtService({ secret: getJwtSecret() });
    let utilizadorAtivo: UtilizadorAtivoService;

    beforeEach(() => {
      utilizadorAtivo = new UtilizadorAtivoService();
      jest.spyOn(utilizadorAtivo, 'estaAtivo').mockResolvedValue(true);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('permite rotas marcadas como @Public()', async () => {
      const reflector = {
        getAllAndOverride: jest.fn().mockReturnValue(true),
      } as unknown as Reflector;
      const guard = new JwtAuthGuard(jwtService, reflector, utilizadorAtivo);

      await expect(
        guard.canActivate(mockContext({ headers: {} })),
      ).resolves.toBe(true);
    });

    it('aceita Bearer JWT válido de conta ativa e preenche req.user', async () => {
      const reflector = {
        getAllAndOverride: jest.fn().mockReturnValue(false),
      } as unknown as Reflector;
      const guard = new JwtAuthGuard(jwtService, reflector, utilizadorAtivo);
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

    it('rejeita com 401 TOKEN_INVALIDO quando o token é válido mas a conta está desativada', async () => {
      const reflector = {
        getAllAndOverride: jest.fn().mockReturnValue(false),
      } as unknown as Reflector;
      jest.spyOn(utilizadorAtivo, 'estaAtivo').mockResolvedValueOnce(false);
      const guard = new JwtAuthGuard(jwtService, reflector, utilizadorAtivo);
      const token = await jwtService.signAsync({
        sub: 3,
        email: 'operador@trashcanned.pt',
        role: Role.OPERADOR,
      });

      await expect(
        guard.canActivate(
          mockContext({ headers: { authorization: `Bearer ${token}` } }),
        ),
      ).rejects.toThrow(new UnauthorizedException(TOKEN_INVALIDO));
    });

    it('rejeita token em falta ou inválido com 401', async () => {
      const reflector = {
        getAllAndOverride: jest.fn().mockReturnValue(false),
      } as unknown as Reflector;
      const guard = new JwtAuthGuard(jwtService, reflector, utilizadorAtivo);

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

  describe('Segredos de autenticação (KAN-105)', () => {
    const envOriginal = { ...process.env };

    afterEach(() => {
      process.env = { ...envOriginal };
    });

    it('recusa arrancar fora de dev quando JWT_SECRET ou INTERNAL_SERVICE_TOKEN estão em falta', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.ALLOW_DEV_SECRETS;
      delete process.env.JWT_SECRET;
      delete process.env.INTERNAL_SERVICE_TOKEN;

      expect(() => getJwtSecret()).toThrow(/JWT_SECRET/);
      expect(() => getInternalServiceToken()).toThrow(/INTERNAL_SERVICE_TOKEN/);
      expect(() => validarSegredosAuth()).toThrow(/JWT_SECRET/);

      process.env.JWT_SECRET = 'segredo-producao';
      expect(() => validarSegredosAuth()).toThrow(/INTERNAL_SERVICE_TOKEN/);
    });

    it('aceita segredos explícitos em produção e permite fallback com ALLOW_DEV_SECRETS=true', () => {
      process.env.NODE_ENV = 'production';
      process.env.JWT_SECRET = 'segredo-producao';
      process.env.INTERNAL_SERVICE_TOKEN = 'token-producao';

      expect(getJwtSecret()).toBe('segredo-producao');
      expect(getInternalServiceToken()).toBe('token-producao');
      expect(() => validarSegredosAuth()).not.toThrow();

      delete process.env.JWT_SECRET;
      delete process.env.INTERNAL_SERVICE_TOKEN;
      process.env.ALLOW_DEV_SECRETS = 'true';

      expect(getJwtSecret()).toBe('trashcanned-dev-jwt-secret-change-me');
      expect(getInternalServiceToken()).toBe('trashcanned-dev-internal-token');
    });
  });
});
