import {
  BadGatewayException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { RotaEstado } from '@prisma/client';
import { chamarServicoInterno, urlSystem } from '../servicos-internos';
import { ClienteCicloVidaRotas, ContentorRota } from './ciclo-vida-rotas';
import { ContentorDto } from './inventario.types';
import { PedidoDirecoes, RespostaDirecoes } from './otimizacao-ors';
import {
  AtualizacaoRotaDto,
  DepositoDto,
  NovaRecolhaDto,
  PaginaRotasDto,
  RecolhaInseridaDto,
  RotaDto,
  SubstituicaoParagensDto,
} from './rotas.types';

// null when System answers 404; any other error keeps its status.
async function ouNulo<T>(pedido: Promise<T>): Promise<T | null> {
  try {
    return await pedido;
  } catch (erro) {
    if (
      erro instanceof HttpException &&
      erro.getStatus() === (HttpStatus.NOT_FOUND as number)
    ) {
      return null;
    }
    throw erro;
  }
}

// Process -> System over HTTP with the internal service token (KAN-57).
@Injectable()
export class ClienteCicloVidaRotasHttp implements ClienteCicloVidaRotas {
  rota(id: number): Promise<RotaDto | null> {
    return ouNulo(
      chamarServicoInterno<RotaDto>(urlSystem(), `/system/rotas/${id}`),
    );
  }

  async rotasEmCurso(operadorId: number): Promise<RotaDto[]> {
    const params = new URLSearchParams({
      estado: RotaEstado.EM_CURSO,
      operador_id: String(operadorId),
      limit: '100',
    });
    const pagina = await chamarServicoInterno<PaginaRotasDto>(
      urlSystem(),
      `/system/rotas?${params.toString()}`,
    );
    return pagina.items;
  }

  async contentor(id: string): Promise<ContentorRota | null> {
    const contentor = await ouNulo(
      chamarServicoInterno<ContentorDto>(
        urlSystem(),
        `/system/contentores/${encodeURIComponent(id)}`,
      ),
    );
    return contentor
      ? {
          id: contentor.id,
          localizacao: contentor.localizacao,
        }
      : null;
  }

  deposito(id: number): Promise<DepositoDto | null> {
    return ouNulo(
      chamarServicoInterno<DepositoDto>(urlSystem(), `/system/depositos/${id}`),
    );
  }

  contentoresPendentes(): Promise<string[]> {
    return chamarServicoInterno<string[]>(
      urlSystem(),
      '/system/rotas/contentores-pendentes',
    );
  }

  async direcoes(pedido: PedidoDirecoes): Promise<RespostaDirecoes | null> {
    try {
      return await chamarServicoInterno<RespostaDirecoes>(
        urlSystem(),
        '/system/otimizacao/direcoes',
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

  atualizarRota(id: number, alteracao: AtualizacaoRotaDto): Promise<RotaDto> {
    return chamarServicoInterno<RotaDto>(urlSystem(), `/system/rotas/${id}`, {
      method: 'PATCH',
      body: alteracao,
    });
  }

  substituirParagens(
    id: number,
    pedido: SubstituicaoParagensDto,
  ): Promise<RotaDto> {
    return chamarServicoInterno<RotaDto>(
      urlSystem(),
      `/system/rotas/${id}/paragens`,
      { method: 'PUT', body: pedido },
    );
  }

  inserirRecolha(
    rotaId: number,
    paragemId: number,
    pedido: NovaRecolhaDto,
  ): Promise<RecolhaInseridaDto> {
    return chamarServicoInterno<RecolhaInseridaDto>(
      urlSystem(),
      `/system/rotas/${rotaId}/paragens/${paragemId}/recolhas`,
      { method: 'POST', body: pedido },
    );
  }
}
