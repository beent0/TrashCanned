import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { Alerta, ESTADOS_ABERTOS } from './alertas';
import {
  ContentoresRepository,
  CopiaContentorSync,
  TxContentores,
} from './sincronizacao-contentores';

@Injectable()
export class ContentoresPrismaRepository extends ContentoresRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  executar<T>(fn: (tx: TxContentores) => Promise<T>): Promise<T> {
    return this.prisma.$transaction((tx) => fn(new TxPrisma(tx)));
  }
}

class TxPrisma implements TxContentores {
  constructor(private readonly tx: Prisma.TransactionClient) {}

  async obter(contentorId: string): Promise<CopiaContentorSync | null> {
    const c = await this.tx.copiaContentor.findUnique({
      where: { contentorId },
    });
    if (!c) return null;
    return {
      contentorId: c.contentorId,
      zona: c.zona,
      latitude: c.latitude.toNumber(),
      longitude: c.longitude.toNumber(),
      limiarAviso: c.limiarAviso.toNumber(),
      limiarCritico: c.limiarCritico.toNumber(),
      ultimaRecolha: c.ultimaRecolha,
      sensorId: c.sensorId,
      sensorAssociadoEm: c.sensorAssociadoEm,
      correcaoPp: c.correcaoPp.toNumber(),
      removidoEm: c.removidoEm,
    };
  }

  async criar(copia: CopiaContentorSync): Promise<void> {
    await this.tx.copiaContentor.create({ data: copia });
  }

  async atualizar(
    contentorId: string,
    dados: Partial<CopiaContentorSync>,
  ): Promise<void> {
    await this.tx.copiaContentor.update({
      where: { contentorId },
      data: { ...dados, atualizadoEm: new Date() },
    });
  }

  async libertarSensor(
    sensorId: string,
    excetoContentorId: string,
  ): Promise<void> {
    // Serializes concurrent moves of the same sensor across replicas; READ COMMITTED alone could leave two rows holding it.
    await this.tx
      .$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${sensorId}))`;
    await this.tx.copiaContentor.updateMany({
      where: { sensorId, contentorId: { not: excetoContentorId } },
      data: { sensorId: null, sensorAssociadoEm: null },
    });
  }

  resolverAlertasAbertos(contentorId: string): Promise<Alerta[]> {
    return this.tx.alerta.updateManyAndReturn({
      where: { contentorId, estado: { in: ESTADOS_ABERTOS } },
      data: { estado: 'RESOLVIDO', resolvidoPorId: null },
    });
  }
}
