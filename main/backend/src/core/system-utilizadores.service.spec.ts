import { BadRequestException, ConflictException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SystemUtilizadoresService } from './system-utilizadores.service';

describe('SystemUtilizadoresService', () => {
  let service: SystemUtilizadoresService;
  let prismaMock: {
    utilizador: {
      count: jest.Mock;
      findMany: jest.Mock;
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    empresa: {
      findUnique: jest.Mock;
      findMany: jest.Mock;
      create: jest.Mock;
    };
    auditoria: {
      create: jest.Mock;
      findMany: jest.Mock;
    };
    $transaction: jest.Mock;
  };

  beforeEach(() => {
    prismaMock = {
      utilizador: {
        count: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      empresa: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
      },
      auditoria: {
        create: jest.fn(),
        findMany: jest.fn(),
      },
      $transaction: jest.fn((cb: (tx: unknown) => Promise<unknown>) =>
        cb(prismaMock),
      ),
    };

    service = new SystemUtilizadoresService(
      prismaMock as unknown as PrismaService,
    );
  });

  it('cria operador com empresa e regista auditoria', async () => {
    prismaMock.empresa.findUnique.mockResolvedValue({
      id: 1,
      nome: 'EcoAçores Recolha Lda.',
    });
    prismaMock.utilizador.create.mockResolvedValue({
      id: 10,
      nome: 'João Silva',
      email: 'joao@ecoacores.pt',
      passwordHash: 'hash',
      role: Role.OPERADOR,
      ativo: true,
      empresaId: 1,
      empresa: { id: 1, nome: 'EcoAçores Recolha Lda.' },
      criadoEm: new Date(),
    });

    const criado = await service.criarUtilizador(
      {
        nome: 'João Silva',
        email: 'Joao@EcoAcores.pt',
        password: 'password123',
        role: Role.OPERADOR,
        empresa_id: 1,
      },
      1,
    );

    expect(criado.email).toBe('joao@ecoacores.pt');
    expect(criado.empresa).toEqual({ id: 1, nome: 'EcoAçores Recolha Lda.' });
    expect(prismaMock.auditoria.create).toHaveBeenCalledWith({
      data: {
        utilizadorId: 1,
        acao: 'CRIAR_UTILIZADOR',
        entidade: 'UTILIZADOR',
        entidadeId: '10',
      },
    });
  });

  it('impede administrador de desativar a própria conta', async () => {
    prismaMock.utilizador.findUnique.mockResolvedValue({
      id: 1,
      nome: 'Admin',
      email: 'admin@trashcanned.pt',
      passwordHash: 'hash',
      role: Role.ADMIN,
      ativo: true,
      empresaId: null,
      empresa: null,
      criadoEm: new Date(),
    });

    await expect(
      service.atualizarUtilizador(1, { ativo: false }, 1),
    ).rejects.toThrow(BadRequestException);
  });

  it('desativa utilizador e regista DESATIVAR_UTILIZADOR na auditoria', async () => {
    prismaMock.utilizador.findUnique.mockResolvedValue({
      id: 4,
      nome: 'Técnico',
      email: 'tecnico@trashcanned.pt',
      passwordHash: 'hash',
      role: Role.TECNICO,
      ativo: true,
      empresaId: null,
      empresa: null,
      criadoEm: new Date(),
    });
    prismaMock.utilizador.update.mockResolvedValue({
      id: 4,
      nome: 'Técnico',
      email: 'tecnico@trashcanned.pt',
      passwordHash: 'hash',
      role: Role.TECNICO,
      ativo: false,
      empresaId: null,
      empresa: null,
      criadoEm: new Date(),
    });

    const res = await service.atualizarUtilizador(4, { ativo: false }, 1);
    expect(res.ativo).toBe(false);
    expect(prismaMock.auditoria.create).toHaveBeenCalledWith({
      data: {
        utilizadorId: 1,
        acao: 'DESATIVAR_UTILIZADOR',
        entidade: 'UTILIZADOR',
        entidadeId: '4',
      },
    });
  });

  it('devolve 409 quando o e-mail já existe', async () => {
    prismaMock.utilizador.create.mockRejectedValue({ code: 'P2002' });

    await expect(
      service.criarUtilizador({
        nome: 'Duplicado',
        email: 'admin@trashcanned.pt',
        password: 'password123',
        role: Role.ADMIN,
      }),
    ).rejects.toThrow(ConflictException);
  });
});
