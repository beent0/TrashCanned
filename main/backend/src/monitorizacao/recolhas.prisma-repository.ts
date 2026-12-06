import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ESTADOS_ABERTOS } from './alertas';
import {
  DecidirRecolha,
  RecolhasRepository,
  ResultadoRegistarRecolha,
} from './processamento-recolhas';

@Injectable()
export class RecolhasPrismaRepository extends RecolhasRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  registarRecolha(
    contentorId: string,
    decidir: DecidirRecolha,
  ): Promise<ResultadoRegistarRecolha> {
    return this.prisma.$transaction(async (tx) => {
      // Touching the copy row takes its lock until COMMIT, serializing this with readings of the same container.
      const { count } = await tx.copiaContentor.updateMany({
        where: { contentorId },
        data: { atualizadoEm: new Date() },
      });
      if (count === 0) return { desconhecido: true };

      const copia = await tx.copiaContentor.findUniqueOrThrow({
        where: { contentorId },
        select: { ultimaRecolha: true },
      });
      const abertos = await tx.alerta.findMany({
        where: { contentorId, estado: { in: ESTADOS_ABERTOS } },
        select: { id: true, tipo: true },
      });
      const decisao = decidir({ ultimaRecolha: copia.ultimaRecolha, abertos });

      await tx.copiaContentor.update({
        where: { contentorId },
        data: { ultimaRecolha: decisao.ultimaRecolha },
      });
      const alertasFechados = await tx.alerta.updateManyAndReturn({
        where: { id: { in: decisao.fechar } },
        data: { estado: 'RESOLVIDO', resolvidoPorId: null },
      });
      return { desconhecido: false, alertasFechados };
    });
  }
}
