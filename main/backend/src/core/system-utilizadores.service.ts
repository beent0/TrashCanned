import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Empresa, Prisma, Role, Utilizador } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { UtilizadorDto } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { PaginaDto } from './inventario.types';
import {
  AuditoriaDto,
  EmpresaCreateDto,
  EmpresaDto,
  UtilizadorCreateDto,
  UtilizadorPatchDto,
} from './utilizadores.types';

type UtilizadorComEmpresa = Utilizador & { empresa: Empresa | null };
type PaginaUtilizadores = PaginaDto<UtilizadorDto>;

const ROLES_VALIDOS = new Set<Role>([
  Role.ADMIN,
  Role.SUPERVISOR,
  Role.OPERADOR,
  Role.TECNICO,
]);

function isPrismaErrorCode(err: unknown, code: string): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === code
  );
}

@Injectable()
export class SystemUtilizadoresService {
  constructor(private readonly prisma: PrismaService) {}

  async listarUtilizadores(filtros: {
    role?: string;
    ativo?: string;
    q?: string;
    page?: string;
    limit?: string;
  }): Promise<PaginaUtilizadores> {
    const { page, limit, skip } = this.parsePaginacao(
      filtros.page,
      filtros.limit,
    );

    const where: Prisma.UtilizadorWhereInput = {};

    if (filtros.role !== undefined && filtros.role.trim() !== '') {
      const roleNormalizado = filtros.role.trim().toUpperCase() as Role;
      if (!ROLES_VALIDOS.has(roleNormalizado)) {
        throw new BadRequestException('Parâmetro role inválido.');
      }
      where.role = roleNormalizado;
    }

    if (filtros.ativo !== undefined && filtros.ativo.trim() !== '') {
      const val = filtros.ativo.trim().toLowerCase();
      if (val === 'true') {
        where.ativo = true;
      } else if (val === 'false') {
        where.ativo = false;
      } else {
        throw new BadRequestException('Parâmetro ativo inválido.');
      }
    }

    if (filtros.q !== undefined && filtros.q.trim() !== '') {
      const termo = filtros.q.trim();
      where.OR = [
        { nome: { contains: termo, mode: 'insensitive' } },
        { email: { contains: termo, mode: 'insensitive' } },
      ];
    }

    const [total, registos] = await Promise.all([
      this.prisma.utilizador.count({ where }),
      this.prisma.utilizador.findMany({
        where,
        include: { empresa: true },
        orderBy: [{ ativo: 'desc' }, { nome: 'asc' }],
        skip,
        take: limit,
      }),
    ]);

    return {
      items: registos.map((u) => this.toUtilizadorDto(u)),
      page,
      limit,
      total,
    };
  }

  async obterUtilizador(id: number): Promise<UtilizadorDto> {
    if (!Number.isInteger(id) || id < 1) {
      throw new BadRequestException('ID de utilizador inválido.');
    }

    const utilizador = await this.prisma.utilizador.findUnique({
      where: { id },
      include: { empresa: true },
    });

    if (!utilizador) {
      throw new NotFoundException('Utilizador não encontrado.');
    }

    return this.toUtilizadorDto(utilizador);
  }

  async criarUtilizador(
    body: Partial<UtilizadorCreateDto>,
    atorId?: number,
  ): Promise<UtilizadorDto> {
    if (!body || typeof body !== 'object') {
      throw new BadRequestException('Corpo do pedido inválido.');
    }

    const nome = this.validarTexto(body.nome, 'nome', 120);
    const email = this.validarEmail(body.email);
    const password = this.validarPassword(body.password);
    const role = this.validarRole(body.role);
    const empresaId = await this.resolverEmpresaId(role, body.empresa_id);
    const ativo = body.ativo === undefined ? true : Boolean(body.ativo);
    const passwordHash = await bcrypt.hash(password, 10);

    try {
      const criado = await this.prisma.$transaction(async (tx) => {
        const novo = await tx.utilizador.create({
          data: {
            nome,
            email,
            passwordHash,
            role,
            empresaId,
            ativo,
          },
          include: { empresa: true },
        });

        if (atorId !== undefined && Number.isInteger(atorId) && atorId > 0) {
          await tx.auditoria.create({
            data: {
              utilizadorId: atorId,
              acao: 'CRIAR_UTILIZADOR',
              entidade: 'UTILIZADOR',
              entidadeId: String(novo.id),
            },
          });
        }

        return novo;
      });

      return this.toUtilizadorDto(criado);
    } catch (err) {
      if (isPrismaErrorCode(err, 'P2002')) {
        throw new ConflictException(
          'Já existe um utilizador registado com este e-mail.',
        );
      }
      throw err;
    }
  }

  async atualizarUtilizador(
    id: number,
    body: Partial<UtilizadorPatchDto>,
    atorId?: number,
  ): Promise<UtilizadorDto> {
    if (!Number.isInteger(id) || id < 1) {
      throw new BadRequestException('ID de utilizador inválido.');
    }
    if (!body || typeof body !== 'object') {
      throw new BadRequestException('Corpo do pedido inválido.');
    }

    const atual = await this.prisma.utilizador.findUnique({
      where: { id },
      include: { empresa: true },
    });
    if (!atual) {
      throw new NotFoundException('Utilizador não encontrado.');
    }

    const data: Prisma.UtilizadorUncheckedUpdateInput = {};

    if (body.nome !== undefined) {
      data.nome = this.validarTexto(body.nome, 'nome', 120);
    }
    if (body.email !== undefined) {
      data.email = this.validarEmail(body.email);
    }
    if (body.password !== undefined && body.password !== '') {
      const pass = this.validarPassword(body.password);
      data.passwordHash = await bcrypt.hash(pass, 10);
    }

    const roleFinal =
      body.role !== undefined ? this.validarRole(body.role) : atual.role;
    if (body.role !== undefined) {
      data.role = roleFinal;
    }

    if (body.empresa_id !== undefined || body.role !== undefined) {
      const empresaInput =
        body.empresa_id !== undefined ? body.empresa_id : atual.empresaId;
      data.empresaId = await this.resolverEmpresaId(roleFinal, empresaInput);
    }

    let acaoAuditoria = 'EDITAR_UTILIZADOR';
    if (body.ativo !== undefined) {
      if (typeof body.ativo !== 'boolean') {
        throw new BadRequestException('O campo ativo tem de ser booleano.');
      }
      if (!body.ativo && atorId !== undefined && atorId === id) {
        throw new BadRequestException(
          'Não é possível desativar a própria conta de administrador.',
        );
      }
      data.ativo = body.ativo;
      if (body.ativo !== atual.ativo) {
        acaoAuditoria = body.ativo
          ? 'ATIVAR_UTILIZADOR'
          : 'DESATIVAR_UTILIZADOR';
      }
    }

    try {
      const atualizado = await this.prisma.$transaction(async (tx) => {
        const reg = await tx.utilizador.update({
          where: { id },
          data,
          include: { empresa: true },
        });

        if (atorId !== undefined && Number.isInteger(atorId) && atorId > 0) {
          await tx.auditoria.create({
            data: {
              utilizadorId: atorId,
              acao: acaoAuditoria,
              entidade: 'UTILIZADOR',
              entidadeId: String(id),
            },
          });
        }

        return reg;
      });

      return this.toUtilizadorDto(atualizado);
    } catch (err) {
      if (isPrismaErrorCode(err, 'P2002')) {
        throw new ConflictException(
          'Já existe um utilizador registado com este e-mail.',
        );
      }
      throw err;
    }
  }

  async listarEmpresas(): Promise<EmpresaDto[]> {
    const empresas = await this.prisma.empresa.findMany({
      orderBy: { nome: 'asc' },
    });
    return empresas.map((e) => ({ id: e.id, nome: e.nome }));
  }

  async criarEmpresa(body: Partial<EmpresaCreateDto>): Promise<EmpresaDto> {
    if (!body || typeof body !== 'object') {
      throw new BadRequestException('Corpo do pedido inválido.');
    }
    const nome = this.validarTexto(body.nome, 'nome', 120);

    try {
      const criada = await this.prisma.empresa.create({
        data: { nome },
      });
      return { id: criada.id, nome: criada.nome };
    } catch (err) {
      if (isPrismaErrorCode(err, 'P2002')) {
        throw new ConflictException('Já existe uma empresa com esse nome.');
      }
      throw err;
    }
  }

  async listarAuditoria(limitRaw?: string): Promise<AuditoriaDto[]> {
    const limit =
      limitRaw === undefined
        ? 25
        : Math.min(100, Math.max(1, Number(limitRaw)));
    const registos = await this.prisma.auditoria.findMany({
      take: Number.isFinite(limit) ? limit : 25,
      orderBy: { data: 'desc' },
      include: { utilizador: { select: { nome: true } } },
    });

    return registos.map((a) => ({
      id: a.id.toString(),
      utilizador_id: a.utilizadorId,
      utilizador_nome: a.utilizador.nome,
      acao: a.acao,
      entidade: a.entidade,
      entidade_id: a.entidadeId,
      data: a.data.toISOString(),
    }));
  }

  private async resolverEmpresaId(
    role: Role,
    empresaIdRaw: number | null | undefined,
  ): Promise<number | null> {
    if (role !== Role.OPERADOR) {
      return null;
    }
    if (empresaIdRaw === undefined || empresaIdRaw === null) {
      return null;
    }
    const id = Number(empresaIdRaw);
    if (!Number.isInteger(id) || id < 1) {
      throw new BadRequestException('empresa_id inválido.');
    }
    const empresa = await this.prisma.empresa.findUnique({ where: { id } });
    if (!empresa) {
      throw new BadRequestException('A empresa indicada não existe.');
    }
    return empresa.id;
  }

  private validarTexto(valor: unknown, campo: string, max: number): string {
    if (typeof valor !== 'string' || valor.trim().length === 0) {
      throw new BadRequestException(`O campo ${campo} é obrigatório.`);
    }
    const limpo = valor.trim();
    if (limpo.length > max) {
      throw new BadRequestException(
        `O campo ${campo} excede ${max} caracteres.`,
      );
    }
    return limpo;
  }

  private validarEmail(valor: unknown): string {
    const email = this.validarTexto(valor, 'email', 160).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException('Formato de e-mail inválido.');
    }
    return email;
  }

  private validarPassword(valor: unknown): string {
    if (typeof valor !== 'string' || valor.length < 6) {
      throw new BadRequestException(
        'A palavra-passe deve ter pelo menos 6 caracteres.',
      );
    }
    return valor;
  }

  private validarRole(valor: unknown): Role {
    if (typeof valor !== 'string') {
      throw new BadRequestException('O campo role é obrigatório.');
    }
    const role = valor.trim().toUpperCase() as Role;
    if (!ROLES_VALIDOS.has(role)) {
      throw new BadRequestException('Perfil (role) inválido.');
    }
    return role;
  }

  private parsePaginacao(
    rawPage?: string,
    rawLimit?: string,
  ): { page: number; limit: number; skip: number } {
    const page = rawPage === undefined ? 1 : Number(rawPage);
    const limit = rawLimit === undefined ? 50 : Number(rawLimit);

    if (!Number.isInteger(page) || page < 1) {
      throw new BadRequestException('Parâmetro page inválido.');
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new BadRequestException('Parâmetro limit inválido (1..100).');
    }

    return { page, limit, skip: (page - 1) * limit };
  }

  private toUtilizadorDto(u: UtilizadorComEmpresa): UtilizadorDto {
    return {
      id: u.id,
      nome: u.nome,
      email: u.email,
      role: u.role,
      ativo: u.ativo,
      empresa: u.empresa ? { id: u.empresa.id, nome: u.empresa.nome } : null,
    };
  }
}
