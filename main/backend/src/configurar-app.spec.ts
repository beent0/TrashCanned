import type { Server } from 'http';
import { INestApplication } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { LoginRateLimiter } from './auth/login-rate-limiter';
import { ExperienceAuthController } from './experience/auth.controller';
import { ExperienceAuthService } from './experience/auth.service';
import { configurarApp } from './configurar-app';

describe('configurarApp (trust proxy)', () => {
  let app: INestApplication;
  let fetchSpy: jest.SpyInstance;

  beforeEach(async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 401,
      json: () => Promise.resolve({ message: 'Credenciais inválidas.' }),
    } as Response);
    const mod = await Test.createTestingModule({
      controllers: [ExperienceAuthController],
      providers: [ExperienceAuthService, LoginRateLimiter],
    }).compile();
    const nest = mod.createNestApplication<NestExpressApplication>();
    configurarApp(nest);
    app = await nest.init();
  });

  afterEach(async () => {
    await app.close();
    fetchSpy.mockRestore();
  });

  const login = (ip: string) =>
    request(app.getHttpServer() as Server)
      .post('/api/v1/exp/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ email: 'a@b.pt', password: 'x' });

  it('limita o login por IP de cliente (X-Forwarded-For), não por IP do proxy', async () => {
    for (let i = 0; i < 5; i++) {
      expect((await login('10.0.0.1')).status).toBe(401);
    }
    expect((await login('10.0.0.1')).status).toBe(429);
    expect((await login('10.0.0.2')).status).toBe(401);
  });

  it('usa só a entrada do proxy: um X-Forwarded-For forjado pelo cliente não muda o balde', async () => {
    for (let i = 0; i < 5; i++) {
      expect((await login('10.0.0.1')).status).toBe(401);
    }
    expect((await login('10.9.9.9, 10.0.0.1')).status).toBe(429);
  });
});
