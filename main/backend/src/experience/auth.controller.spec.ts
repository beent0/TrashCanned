import {
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { LoginRateLimiter } from '../auth/login-rate-limiter';
import { ExperienceAuthController } from './auth.controller';
import { ExperienceAuthService } from './auth.service';

describe('ExperienceAuthController', () => {
  let controller: ExperienceAuthController;
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    const rateLimiter = new LoginRateLimiter();
    const service = new ExperienceAuthService(rateLimiter);
    controller = new ExperienceAuthController(service);
    fetchSpy = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('encaminha login válido e devolve AuthResponse', async () => {
    const authResponse = {
      access_token: 'jwt-token',
      token_type: 'Bearer',
      expires_in: 3600,
      utilizador: {
        id: 1,
        nome: 'Administrador TrashCanned',
        email: 'admin@trashcanned.pt',
        role: Role.ADMIN,
        ativo: true,
        empresa: null,
      },
    };

    fetchSpy.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve(authResponse),
    });

    const req = { ip: '127.0.0.1' } as Request;
    const res = await controller.login(
      { email: 'admin@trashcanned.pt', password: 'trashcanned' },
      req,
    );

    expect(res).toEqual(authResponse);
  });

  it('aplica rate limiting (429) após 5 tentativas falhadas (401)', async () => {
    fetchSpy.mockResolvedValue({
      ok: false,
      status: 401,
      json: () => Promise.resolve({ message: 'Credenciais inválidas.' }),
    });

    const req = { ip: '192.168.1.50' } as Request;

    for (let i = 0; i < 5; i++) {
      await expect(
        controller.login({ email: 'admin@trashcanned.pt', password: 'x' }, req),
      ).rejects.toThrow(HttpException);
    }

    try {
      await controller.login(
        { email: 'admin@trashcanned.pt', password: 'x' },
        req,
      );
      fail('Deveria lançar 429');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  });

  it('devolve perfil autenticado em GET /exp/me com token de serviço', async () => {
    const perfil = {
      id: 2,
      nome: 'Supervisor Operacional',
      email: 'supervisor@trashcanned.pt',
      role: Role.SUPERVISOR,
      ativo: true,
      empresa: null,
    };

    fetchSpy.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve(perfil),
    });

    const res = await controller.me({
      sub: 2,
      email: 'supervisor@trashcanned.pt',
      role: Role.SUPERVISOR,
    });

    expect(res).toEqual(perfil);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/api/v1/process/utilizadores/2');
    expect((init.headers as Record<string, string>).Authorization).toMatch(
      /^Bearer /,
    );
  });

  it('rejeita GET /exp/me sem utilizador autenticado', () => {
    expect(() => controller.me(undefined)).toThrow(UnauthorizedException);
  });
});
