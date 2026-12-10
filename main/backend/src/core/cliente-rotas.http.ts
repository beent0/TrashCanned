import {
  BadGatewayException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { RotaEstado } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  chamarServicoInterno,
  urlMonitorizacao,
  urlSystem,
} from '../servicos-internos';
import { ClienteRotas, ContentorElegivel } from './geracao-rotas';
import { RotaDoDia } from './gravacao-rotas';
import { PedidoOtimizacao, RespostaOtimizacao } from './otimizacao-ors';
import { diaUtc } from './rotas-util';
import { DepositoDto, RotaCreateDto, RotaDto } from './rotas.types';

interface ContentorMonitorizacao {
  id: string;
  localizacao: [number, number];
  nivel_estado: 'NORMAL' | 'AVISO' | 'CRITICO' | null;
}

// Process -> System and Process -> monitorizacao over HTTP with the internal
// service token, as UC19_v3 draws it.
@Injectable()
export class ClienteRotasHttp implements ClienteRotas {
  constructor(private readonly prisma: PrismaService) {}

  async contentoresElegiveis(): Promise<ContentorElegivel[]> {
    const contentores = await chamarServicoInterno<ContentorMonitorizacao[]>(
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

  contentoresPendentes(ignorar?: RotaDoDia): Promise<string[]> {
    const query = ignorar
      ? `?${new URLSearchParams({ data: ignorar.data, deposito_id: String(ignorar.depositoId) })}`
      : '';
    return chamarServicoInterno<string[]>(
      urlSystem(),
      `/system/rotas/contentores-pendentes${query}`,
    );
  }

  async deposito(id: number): Promise<DepositoDto | null> {
    try {
      return await chamarServicoInterno<DepositoDto>(
        urlSystem(),
        `/system/depositos/${id}`,
      );
    } catch (erro) {
      // The helper keeps System's status: 404 means no such depot.
      if (
        erro instanceof HttpException &&
        erro.getStatus() === (HttpStatus.NOT_FOUND as number)
      ) {
        return null;
      }
      throw erro;
    }
  }

  depositos(): Promise<DepositoDto[]> {
    return chamarServicoInterno<DepositoDto[]>(
      urlSystem(),
      '/system/depositos',
    );
  }

  // Core owns the rotas table; until KAN-87 adds the read endpoints, Process
  // asks the database directly.
  async estadoRota(
    data: string,
    depositoId: number,
  ): Promise<RotaEstado | null> {
    const rota = await this.prisma.rota.findUnique({
      where: {
        data_depositoId: { data: diaUtc(data), depositoId },
      },
      select: { estado: true },
    });
    return rota?.estado ?? null;
  }

  async otimizar(pedido: PedidoOtimizacao): Promise<RespostaOtimizacao | null> {
    try {
      return await chamarServicoInterno<RespostaOtimizacao>(
        urlSystem(),
        '/system/otimizacao/calcular',
        { method: 'POST', body: pedido },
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
    return chamarServicoInterno<RotaDto>(urlSystem(), '/system/rotas', {
      method: 'POST',
      body: rota,
    });
  }
}
