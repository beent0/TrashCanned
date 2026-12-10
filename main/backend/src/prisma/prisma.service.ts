// Dev only: loads backend/.env for `npm run start:dev`. Images exclude .env and dotenv never overrides a variable already set, so in containers all config comes from the environment (KAN-74).
import 'dotenv/config';
import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { comTimeout } from '../com-timeout';

// Client-side limits, so they also fire when the network is partitioned and the server can never answer (KAN-109).
// A plain query that times out (the database check's SELECT 1 among them) is released with an error and the pool
// drops its connection, so a half-open socket cannot hold the check forever. Inside an interactive transaction the
// adapter releases the connection without the error, so it goes back to the pool and its next query times out too.
// Well above normal queries and lock waits, below the 30 s grace period.
const LIMITE_CONSULTA_MS = 10_000;
const LIMITE_LIGACAO_MS = 5_000;

// Cap on closing the pool at shutdown: it waits on every connection, a half-open one included (KAN-109).
const ESPERA_MAXIMA_FIM_PRISMA_MS = 5_000;

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    const adapter = new PrismaPg({
      connectionString: process.env.DATABASE_URL ?? '',
      query_timeout: LIMITE_CONSULTA_MS,
      connectionTimeoutMillis: LIMITE_LIGACAO_MS,
      keepAlive: true,
    });
    super({ adapter });
  }

  // Does not reach the database: the pg adapter connects per query, so a service boots without Postgres and readiness gates traffic (KAN-74).
  async onModuleInit(): Promise<void> {
    if (process.env.DATABASE_URL) {
      await this.$connect();
    }
  }

  // After the HTTP server closed (Nest runs this after dispose), so requests in flight keep their connections (KAN-74).
  async onApplicationShutdown(): Promise<void> {
    try {
      await comTimeout(this.$disconnect(), ESPERA_MAXIMA_FIM_PRISMA_MS);
    } catch (erro) {
      this.logger.warn(
        JSON.stringify({ evento: 'fim_prisma_forcado', erro: String(erro) }),
      );
    }
  }
}
