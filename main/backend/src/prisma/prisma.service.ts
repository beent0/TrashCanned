// Dev only: loads backend/.env for `npm run start:dev`. Images exclude .env and dotenv never overrides a variable already set, so in containers all config comes from the environment (KAN-74).
import 'dotenv/config';
import {
  Injectable,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnApplicationShutdown
{
  constructor() {
    const adapter = new PrismaPg({
      connectionString: process.env.DATABASE_URL ?? '',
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
    await this.$disconnect();
  }
}
