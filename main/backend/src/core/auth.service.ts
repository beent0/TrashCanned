import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Empresa, Utilizador } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import {
  AuthResponseDto,
  JwtUserPayload,
  LoginDto,
  UtilizadorDto,
} from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';

// Hash fictício para manter o tempo de resposta constante quando o e-mail não existe.
const DUMMY_BCRYPT_HASH =
  '$2b$10$CwTycUXWue0Thq9StjUM0uJ8.1m4n9x8Z2Q7V6Y5X4W3V2U1T0S9R';

type UtilizadorComEmpresa = Utilizador & { empresa: Empresa | null };

@Injectable()
export class CoreAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  async login(body: Partial<LoginDto>): Promise<AuthResponseDto> {
    if (
      typeof body?.email !== 'string' ||
      typeof body?.password !== 'string' ||
      !body.email.trim() ||
      !body.password
    ) {
      throw new BadRequestException('Email e password são obrigatórios.');
    }

    const email = body.email.trim().toLowerCase();
    const utilizador = await this.prisma.utilizador.findUnique({
      where: { email },
      include: { empresa: true },
    });

    const hashToCompare = utilizador
      ? utilizador.passwordHash
      : DUMMY_BCRYPT_HASH;
    const passwordOk = await bcrypt.compare(body.password, hashToCompare);

    if (!utilizador || !utilizador.ativo || !passwordOk) {
      throw new UnauthorizedException(
        'Credenciais inválidas ou conta desativada.',
      );
    }

    const payload: JwtUserPayload = {
      sub: utilizador.id,
      email: utilizador.email,
      role: utilizador.role,
    };

    const accessToken = await this.jwtService.signAsync(payload);

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: 3600,
      utilizador: this.toDto(utilizador),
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

    return this.toDto(utilizador);
  }

  private toDto(utilizador: UtilizadorComEmpresa): UtilizadorDto {
    return {
      id: utilizador.id,
      nome: utilizador.nome,
      email: utilizador.email,
      role: utilizador.role,
      ativo: utilizador.ativo,
      empresa: utilizador.empresa
        ? { id: utilizador.empresa.id, nome: utilizador.empresa.nome }
        : null,
    };
  }
}
