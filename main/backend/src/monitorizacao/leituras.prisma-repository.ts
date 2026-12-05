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

  async guardarLeitura(leitura: NovaLeitura): Promise<ResultadoGuardar> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.leitura.create({
          data: {
            sensorId: leitura.sensorId,
            contentorId: leitura.contentorId,
            nivelMedido: leitura.nivelMedido,
            nivelEnchimento: leitura.nivelEnchimento,
            dataHora: leitura.dataHora,
          },
        });
        // "Newer" and "value changed" are decided in the UPDATEs themselves, so concurrent replicas cannot move the level backwards.
        const maisNova: Prisma.CopiaContentorWhereInput = {
          contentorId: leitura.contentorId,
          OR: [
            { ultimaComunicacao: null },
            { ultimaComunicacao: { lt: leitura.dataHora } },
          ],
        };
        const { count } = await tx.copiaContentor.updateMany({
          where: {
            AND: [maisNova, { nivelAtual: { not: leitura.nivelEnchimento } }],
          },
          data: {
            nivelAtual: leitura.nivelEnchimento,
            ultimaComunicacao: leitura.dataHora,
            atualizadoEm: new Date(),
          },
        });
        if (count === 0) {
          await tx.copiaContentor.updateMany({
            where: maisNova,
            data: {
              ultimaComunicacao: leitura.dataHora,
              atualizadoEm: new Date(),
            },
          });
        }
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
