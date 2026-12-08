import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ESTADOS_ABERTOS } from './alertas';
import {
  DecidirSemComunicacao,
  ResultadoVerificar,
  SensoresRepository,
} from './verificacao-sensores';

// Two-key advisory lock (class, id): Postgres keeps two-int keys apart from the single-bigint ones,
// such as KAN-81's per-sensor hashtext(sensor_id) locks. Each scheduled job takes its own id in this class.
const CLASSE_LOCK_AGENDADAS = 58;
const ID_LOCK_SENSORES = 1;

interface LinhaCopia {
  contentor_id: string;
  sensor_id: string | null;
  sensor_associado_em: Date | null;
  ultima_comunicacao: Date | null;
}

@Injectable()
export class SensoresPrismaRepository extends SensoresRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  verificar(
    agora: Date,
    decidir: DecidirSemComunicacao,
  ): Promise<ResultadoVerificar> {
    return this.prisma.$transaction(async (tx) => {
      // Transaction-scoped: released at COMMIT or ROLLBACK, so a pooled connection can never keep it.
      const [{ obtido }] = await tx.$queryRaw<{ obtido: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(${CLASSE_LOCK_AGENDADAS}::int, ${ID_LOCK_SENSORES}::int) AS obtido`;
      if (!obtido) return { bloqueado: true };

      // Rows a reading is updating right now are skipped (that sensor is talking); a reading that arrives
      // after this waits for COMMIT, then sees the new alert open and closes it.
      const copias = await tx.$queryRaw<LinhaCopia[]>`
        SELECT contentor_id, sensor_id, sensor_associado_em, ultima_comunicacao
        FROM monitorizacao.copia_contentores
        WHERE sensor_id IS NOT NULL
        FOR UPDATE SKIP LOCKED`;
      const abertos = await tx.alerta.findMany({
        where: {
          contentorId: { in: copias.map((c) => c.contentor_id) },
          tipo: 'SENSOR_SEM_COMUNICACAO',
          estado: { in: ESTADOS_ABERTOS },
        },
        select: { contentorId: true },
      });
      const comAlerta = new Set(abertos.map((a) => a.contentorId));

      const novos = decidir(
        copias.map((c) => ({
          contentorId: c.contentor_id,
          sensorId: c.sensor_id,
          sensorAssociadoEm: c.sensor_associado_em,
          ultimaComunicacao: c.ultima_comunicacao,
          alertaAberto: comAlerta.has(c.contentor_id),
        })),
      );
      const alertasCriados = await tx.alerta.createManyAndReturn({
        data: novos.map((n) => ({
          contentorId: n.contentorId,
          sensorId: n.sensorId,
          tipo: 'SENSOR_SEM_COMUNICACAO' as const,
          descricao: n.descricao,
          data: agora,
        })),
      });
      return { bloqueado: false, alertasCriados };
    });
  }
}
