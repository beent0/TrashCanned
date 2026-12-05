import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

// Sets the per-service DB passwords from the environment (KAN-54), so no password lives in a migration.
// Runs as the schema owner after `prisma migrate deploy`, which creates the roles without a password.
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});

const passwords: Record<string, string | undefined> = {
  trashcanned_core: process.env.CORE_DB_PASSWORD,
  monitorizacao_svc: process.env.MONITORIZACAO_DB_PASSWORD,
};

async function main() {
  for (const [role, password] of Object.entries(passwords)) {
    if (!password) throw new Error(`Missing password for DB role ${role}`);
    // ALTER ROLE takes no bind parameters: format() with %I/%L quotes the role and the password safely.
    const [{ sql }] = await prisma.$queryRaw<{ sql: string }[]>`
      SELECT format('ALTER ROLE %I PASSWORD %L', ${role}::text, ${password}::text) AS sql`;
    await prisma.$executeRawUnsafe(sql);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
