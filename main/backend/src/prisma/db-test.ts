import { Client } from 'pg';
import { PrismaService } from './prisma.service';

// Helpers for the Postgres-backed tests (`npm run test:db`, KAN-86).

// The tests truncate tables: refuse any database whose name does not end in _test, so a dev or prod URL is never wiped.
export function urlBaseDadosTeste(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'npm run test:db needs DATABASE_URL pointing at a migrated Postgres database named *_test',
    );
  }
  const nome = new URL(url).pathname.slice(1);
  if (!nome.endsWith('_test')) {
    throw new Error(
      `npm run test:db truncates tables: database "${nome}" must end in _test`,
    );
  }
  return url;
}

export function criarPrismaTeste(): PrismaService {
  urlBaseDadosTeste();
  return new PrismaService();
}

export async function truncar(prisma: PrismaService): Promise<void> {
  // CASCADE empties leituras and alertas, which reference the copy rows.
  await prisma.$executeRawUnsafe(
    'TRUNCATE monitorizacao.copia_contentores RESTART IDENTITY CASCADE',
  );
}

// Opens a second connection, starts a transaction and runs `sql` in it (e.g. a FOR UPDATE or an advisory lock).
// The locks stay held until the returned function commits.
export async function segurarEmTransacao(
  sql: string,
  parametros: unknown[] = [],
): Promise<() => Promise<void>> {
  const cliente = new Client({ connectionString: urlBaseDadosTeste() });
  await cliente.connect();
  abertos.add(cliente);
  await cliente.query('BEGIN');
  await cliente.query(sql, parametros);
  return async () => {
    await cliente.query('COMMIT');
    await cliente.end();
    abertos.delete(cliente);
  };
}

// A failed expect skips the commit: end the holder anyway, or its locks block the next test and jest never exits.
const abertos = new Set<Client>();
afterEach(async () => {
  for (const cliente of abertos) await cliente.end();
  abertos.clear();
});

// True if `promessa` has not settled after `ms`: the call is waiting on a lock.
export async function continuaPendente(
  promessa: Promise<unknown>,
  ms = 300,
): Promise<boolean> {
  const tempo = Symbol('tempo');
  const primeiro = await Promise.race([
    promessa.then(
      () => null,
      () => null,
    ),
    new Promise((resolver) => setTimeout(() => resolver(tempo), ms)),
  ]);
  return primeiro === tempo;
}
