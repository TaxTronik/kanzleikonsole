// =============================================================================
// Verbindung des Migrationsnutzers für DB-Suiten.
//
// Die Suiten laufen wie die Anwendung ohne Superuser: `prismaOwner` ist
// taxtronik_owner, `prisma` ist taxtronik_app. Manche Fixtures brauchen mehr, etwa
// einen Altbestand, den die heutigen Schutz-Trigger nicht mehr zulassen. Dafür
// gibt es die Verbindung aus EVIDENCE_DB_ADMIN_URL (lokal ersatzweise
// DATABASE_URL), nur gegen eine lokale Datenbank und nie für den geprüften Weg.
// =============================================================================

import type { Prisma } from '@prisma/client';
import { PrismaClient, type PrismaClientInstance } from '../prisma-client';
import { createPostgresAdapter } from '../prisma-adapter';

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

function adminUrl(): string {
  const value = process.env['EVIDENCE_DB_ADMIN_URL'] ?? process.env['DATABASE_URL'];
  if (!value) throw new Error('EVIDENCE_DB_ADMIN_URL oder DATABASE_URL fehlt.');
  if (!LOOPBACK.includes(new URL(value).hostname)) {
    throw new Error('Die Admin-Verbindung der Suiten gilt nur für eine lokale Datenbank.');
  }
  return value;
}

/** Führt `run` über die Admin-Verbindung aus und schließt sie wieder. */
export async function mitAdminVerbindung<T>(
  run: (admin: PrismaClientInstance) => Promise<T>,
): Promise<T> {
  const admin = new PrismaClient({
    adapter: createPostgresAdapter(adminUrl()),
    // Die Vorgaben (2 s für den Verbindungsaufbau, 5 s für die Transaktion) reichen auf einem
    // ausgelasteten Rechner nicht, etwa für 40.000 Belege in einer Anweisung. Hier entstehen nur
    // Fixtures; die Zeitgrenzen des Programms gelten für dessen eigene Verbindungen.
    transactionOptions: { maxWait: 20_000, timeout: 120_000 },
  });
  try {
    return await run(admin);
  } finally {
    await admin.$disconnect();
  }
}

/**
 * ANALYZE für Suiten, die Ausführungspläne prüfen. taxtronik_owner darf die Tabellen
 * nicht analysieren: PostgreSQL warnt dann nur und überspringt sie, und der Plan hinge
 * davon ab, wann Autovacuum zuletzt lief. Deshalb scheitert die Suite ohne das Recht.
 */
export async function analysiere(...tabellen: string[]): Promise<void> {
  await mitAdminVerbindung(async (admin) => {
    const [recht] = await admin.$queryRaw<Array<{ namen: string; erlaubt: boolean }>>`
      SELECT string_agg(t.name::regclass::text, ', ') AS namen,
             bool_and(has_table_privilege(t.name, 'MAINTAIN')) AS erlaubt
        FROM unnest(${tabellen}::text[]) AS t(name)`;
    if (!recht?.erlaubt) throw new Error(`Kein Recht für ANALYZE: ${tabellen.join(', ')}`);
    await admin.$executeRawUnsafe(`ANALYZE ${recht.namen}`);
  });
}

/**
 * Eine Transaktion ohne Schutz-Trigger und Fremdschlüssel. Fehlt das Recht dazu,
 * scheitert die Suite.
 */
export async function ohneSchutztrigger<T>(
  run: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: { timeout?: number },
): Promise<T> {
  return mitAdminVerbindung((admin) =>
    admin.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      return run(tx);
    }, options),
  );
}
