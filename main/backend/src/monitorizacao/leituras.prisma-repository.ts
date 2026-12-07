import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { Alerta, DecidirAlertas, ESTADOS_ABERTOS } from './alertas';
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

  async guardarLeitura(
    leitura: NovaLeitura,
    decidir: DecidirAlertas,
  ): Promise<ResultadoGuardar> {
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
        let atualizadasSemMudanca = 0;
        if (count === 0) {
          ({ count: atualizadasSemMudanca } =
            await tx.copiaContentor.updateMany({
              where: maisNova,
              data: {
                ultimaComunicacao: leitura.dataHora,
                atualizadoEm: new Date(),
              },
            }));
        }

        // shortcut: when the reading is the newest, the UPDATE above holds the copy row's lock until COMMIT, so
        // concurrent readings and collections for this container are serialized and the open-alert check below
        // cannot race (READ COMMITTED). If evaluation ever moves out of this transaction, add a partial unique
        // index on alertas (contentor_id, tipo) WHERE estado IN ('ATIVO','RECONHECIDO').
        const copia = await tx.copiaContentor.findUniqueOrThrow({
          where: { contentorId: leitura.contentorId },
        });
        const abertos = await tx.alerta.findMany({
          where: {
            contentorId: leitura.contentorId,
            estado: { in: ESTADOS_ABERTOS },
          },
          select: { id: true, tipo: true },
        });
        const decisao = decidir({
          maisNova: count > 0 || atualizadasSemMudanca > 0,
          limiarAviso: copia.limiarAviso.toNumber(),
          limiarCritico: copia.limiarCritico.toNumber(),
          ultimaRecolha: copia.ultimaRecolha,
          abertos,
        });
        const alertasFechados = await tx.alerta.updateManyAndReturn({
          where: { id: { in: decisao.fechar } },
          data: { estado: 'RESOLVIDO', resolvidoPorId: null },
        });
        const alertasCriados: Alerta[] = [];
        for (const novo of decisao.criar) {
          alertasCriados.push(
            await tx.alerta.create({
              data: {
                contentorId: leitura.contentorId,
                tipo: novo.tipo,
                descricao: novo.descricao,
              },
            }),
          );
        }
        return {
          duplicada: false,
          nivelMudou: count > 0,
          alertasCriados,
          alertasFechados,
        };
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
