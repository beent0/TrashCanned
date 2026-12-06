import {
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { getJwtSecret } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { CoreAuthController } from './auth.controller';
import { CoreAuthService } from './auth.service';

describe('CoreAuthController', () => {
  let controller: CoreAuthController;
  let findUnique: jest.Mock;
  let validHash: string;

  beforeAll(async () => {
    validHash = await bcrypt.hash('trashcanned', 4);
  });

  beforeEach(() => {
    findUnique = jest.fn();
    const prisma = {
      utilizador: { findUnique },
    } as unknown as PrismaService;
    const jwtService = new JwtService({
      secret: getJwtSecret(),
      signOptions: { expiresIn: 3600 },
    });
    const service = new CoreAuthService(prisma, jwtService);
    controller = new CoreAuthController(service);
  });

  it('autentica utilizador ativo com password correta e devolve JWT', async () => {
    findUnique.mockResolvedValue({
      id: 3,
      nome: 'Operador de Recolha',
      email: 'operador@trashcanned.pt',
      passwordHash: validHash,
      role: Role.OPERADOR,
      ativo: true,
      empresaId: 1,
      empresa: { id: 1, nome: 'EcoAçores Recolha Lda.' },
      criadoEm: new Date('2026-01-01T00:00:00Z'),
    });

    const res = await controller.login({
      email: 'Operador@TrashCanned.pt',
      password: 'trashcanned',
    });

    expect(res.token_type).toBe('Bearer');
    expect(res.expires_in).toBe(3600);
    expect(typeof res.access_token).toBe('string');
    expect(res.utilizador).toEqual({
      id: 3,
      nome: 'Operador de Recolha',
      email: 'operador@trashcanned.pt',
      role: Role.OPERADOR,
      ativo: true,
      empresa: { id: 1, nome: 'EcoAçores Recolha Lda.' },
    });
    expect('passwordHash' in res.utilizador).toBe(false);
  });

  it('rejeita password errada com 401', async () => {
    findUnique.mockResolvedValue({
      id: 1,
      nome: 'Admin',
      email: 'admin@trashcanned.pt',
      passwordHash: validHash,
      role: Role.ADMIN,
      ativo: true,
      empresaId: null,
      empresa: null,
      criadoEm: new Date(),
    });

    await expect(
      controller.login({ email: 'admin@trashcanned.pt', password: 'errada' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejeita conta desativada com 401 mesmo com password correta', async () => {
    findUnique.mockResolvedValue({
      id: 2,
      nome: 'Supervisor',
      email: 'supervisor@trashcanned.pt',
      passwordHash: validHash,
      role: Role.SUPERVISOR,
      ativo: false,
      empresaId: null,
      empresa: null,
      criadoEm: new Date(),
    });

    await expect(
      controller.login({
        email: 'supervisor@trashcanned.pt',
        password: 'trashcanned',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejeita corpo inválido com 400', async () => {
    await expect(controller.login({ email: '' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('devolve dados do utilizador por ID ou 404 se não existir', async () => {
    findUnique.mockResolvedValueOnce({
      id: 4,
      nome: 'Técnico',
      email: 'tecnico@trashcanned.pt',
      passwordHash: validHash,
      role: Role.TECNICO,
      ativo: true,
      empresaId: null,
      empresa: null,
      criadoEm: new Date(),
    });

    await expect(controller.obterUtilizador(4)).resolves.toEqual({
      id: 4,
      nome: 'Técnico',
      email: 'tecnico@trashcanned.pt',
      role: Role.TECNICO,
      ativo: true,
      empresa: null,
    });

    findUnique.mockResolvedValueOnce(null);
    await expect(controller.obterUtilizador(999)).rejects.toThrow(
      NotFoundException,
    );
  });
});
