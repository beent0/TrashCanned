import {
  BadGatewayException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { RotaEstado } from '@prisma/client';
import { getInternalServiceToken } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { ClienteRotas, ContentorElegivel } from './geracao-rotas';
import { PedidoOtimizacao, RespostaOtimizacao } from './otimizacao-ors';
import { DepositoDto } from './system-depositos.controller';
import { RotaCreateDto, RotaDto } from './system-rotas.service';

interface ContentorMonitorizacao {
  id: string;
  localizacao: [number, number];
  nivel_estado: 'NORMAL' | 'AVISO' | 'CRITICO' | null;
}

// The ORS call inside the adapter has its own 10 s limit; keep this above it.
const TIMEOUT_MS = 15_000;

const urlSystem = () =>
  process.env.SYSTEM_URL ??
  process.env.CORE_URL ??
  `http://127.0.0.1:${process.env.PORT ?? '3000'}`;

const urlMonitorizacao = () =>
  process.env.MONITORIZACAO_URL ?? 'http://localhost:3000';

// Process -> System and Process -> monitorizacao over HTTP with the internal
// service token, as UC19_v3 draws it.
@Injectable()
export class ClienteRotasHttp implements ClienteRotas {
  constructor(private readonly prisma: PrismaService) {}

  async contentoresElegiveis(): Promise<ContentorElegivel[]> {
    const contentores = await this.chamar<ContentorMonitorizacao[]>(
      urlMonitorizacao(),
      '/process/monitorizacao/contentores?estado=AVISO,CRITICO',
    );
    return contentores.flatMap((c) =>
      c.nivel_estado === 'AVISO' || c.nivel_estado === 'CRITICO'
        ? [
            {
              id: c.id,
              localizacao: c.localizacao,
              nivel_estado: c.nivel_estado,
            },
          ]
        : [],
    );
  }

  contentoresPendentes(): Promise<string[]> {
    return this.chamar<string[]>(
      urlSystem(),
      '/system/rotas/contentores-pendentes',
    );
  }

  depositos(): Promise<DepositoDto[]> {
    return this.chamar<DepositoDto[]>(urlSystem(), '/system/depositos');
  }

  // Core owns the rotas table; until KAN-87 adds the read endpoints, Process
  // asks the database directly.
  async estadoRota(
    data: string,
    depositoId: number,
  ): Promise<RotaEstado | null> {
    const rota = await this.prisma.rota.findUnique({
      where: {
        data_depositoId: { data: new Date(`${data}T00:00:00Z`), depositoId },
      },
      select: { estado: true },
    });
    return rota?.estado ?? null;
  }

  async otimizar(pedido: PedidoOtimizacao): Promise<RespostaOtimizacao | null> {
    try {
      return await this.chamar<RespostaOtimizacao>(
        urlSystem(),
        '/system/otimizacao/calcular',
        { method: 'POST', body: JSON.stringify(pedido) },
      );
    } catch (erro) {
      if (
        erro instanceof BadGatewayException ||
        (erro instanceof HttpException &&
          erro.getStatus() === (HttpStatus.SERVICE_UNAVAILABLE as number))
      ) {
        return null;
      }
      throw erro;
    }
  }

  gravar(rota: RotaCreateDto): Promise<RotaDto> {
    return this.chamar<RotaDto>(urlSystem(), '/system/rotas', {
      method: 'POST',
      body: JSON.stringify(rota),
    });
  }

  private async chamar<T>(
    base: string,
    caminho: string,
    init?: RequestInit,
  ): Promise<T> {
    let resposta: Response;
    try {
      resposta = await fetch(`${base}/api/v1${caminho}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getInternalServiceToken()}`,
        },
        // A stuck service must not hang a manual request or hold the job's lock.
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new BadGatewayException(`Serviço indisponível: ${caminho}`);
    }
    const dados = (await resposta.json().catch(() => ({}))) as
      T | { message?: string | string[] };
    if (!resposta.ok) {
      const mensagem =
        typeof dados === 'object' && dados !== null && 'message' in dados
          ? dados.message
          : undefined;
      throw new HttpException(
        mensagem ?? `Erro em ${caminho}`,
        resposta.status,
      );
    }
    return dados as T;
  }
}
