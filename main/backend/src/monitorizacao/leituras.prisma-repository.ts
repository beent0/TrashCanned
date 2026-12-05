import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CopiaSensor,
  LeiturasRepository,
  NovaLeitura,
  ResultadoGuardar,
} from './ingestao-leituras';

@Injectable()
export class LeiturasPrismaRepository extends LeiturasRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async encontrarCopiaPorSensor(sensorId: string): Promise<CopiaSensor | null> {
    const copia = await this.prisma.copiaContentor.findFirst({
      where: { sensorId },
    });
    if (!copia) return null;
    return {
      contentorId: copia.contentorId,
      sensorId,
      sensorAssociadoEm: copia.sensorAssociadoEm,
      correcaoPp: copia.correcaoPp.toNumber(),
      ultimaComunicacao: copia.ultimaComunicacao,
    };
  }

  async guardarLeitura(l: NovaLeitura): Promise<ResultadoGuardar> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.leitura.create({
          data: {
            sensorId: l.sensorId,
            contentorId: l.contentorId,
            nivelMedido: l.nivelMedido,
            nivelEnchimento: l.nivelEnchimento,
            dataHora: l.dataHora,
          },
        });
        // "Newer" is decided in the UPDATE itself, so concurrent replicas cannot move the level backwards.
        const { count } = await tx.copiaContentor.updateMany({
          where: {
            contentorId: l.contentorId,
            OR: [
              { ultimaComunicacao: null },
              { ultimaComunicacao: { lt: l.dataHora } },
            ],
          },
          data: {
            nivelAtual: l.nivelEnchimento,
            ultimaComunicacao: l.dataHora,
            atualizadoEm: new Date(),
          },
        });
        // KAN-45: evaluate alerts here, inside the transaction.
        return { duplicada: false, nivelMudou: count > 0 };
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        return { duplicada: true };
      }
      throw e;
    }
  }
}
