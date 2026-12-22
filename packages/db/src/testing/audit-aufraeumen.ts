// =============================================================================
// Entfernt committete Audit-Fixtures einer DB-Suite.
//
// Suiten, die einen Pfad mit mehreren eigenen Transaktionen prüfen, können ihre
// Audit-, Siegel-, Anker- und Archivzeilen nicht zurückrollen. Blieben sie
// stehen, fände der Schritt `pnpm verify:chain` des db-Jobs die absichtlich
// manipulierten Ketten in derselben Datenbank.
//
// Die Tabellen sind nur anfügbar, auch für taxtronik_owner. Das Löschen läuft
// deshalb über die Verbindung des Migrationsnutzers (EVIDENCE_DB_ADMIN_URL,
// lokal ersatzweise DATABASE_URL) und nur gegen eine lokale Datenbank. Fehlt das
// Recht, scheitert die Suite.
// =============================================================================

import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter } from '../prisma-adapter';

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

function adminUrl(): string {
  const value = process.env['EVIDENCE_DB_ADMIN_URL'] ?? process.env['DATABASE_URL'];
  if (!value) throw new Error('EVIDENCE_DB_ADMIN_URL oder DATABASE_URL fehlt.');
  if (!LOOPBACK.includes(new URL(value).hostname)) {
    throw new Error('Audit-Fixtures werden nur in einer lokalen Datenbank gelöscht.');
  }
  return value;
}

/** Löscht die Tenants samt Audit-, Siegel-, Anker-, Archiv- und Einstellungszeilen. */
export async function auditFixturesEntfernen(tenantIds: readonly string[]): Promise<void> {
  if (tenantIds.length === 0) return;
  const tenants = [...tenantIds];
  const admin = new PrismaClient({ adapter: createPostgresAdapter(adminUrl()) });
  try {
    await admin.$transaction(async (tx) => {
      // Schaltet Schutz-Trigger und Fremdschlüssel nur für diese Transaktion ab.
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      const where = { tenantId: { in: tenants } };
      await tx.$executeRaw`DELETE FROM audit_anchor WHERE tenant_id = ANY(${tenants}::uuid[])`;
      await tx.$executeRaw`DELETE FROM audit_seal WHERE tenant_id = ANY(${tenants}::uuid[])`;
      await tx.auditArchive.deleteMany({ where });
      await tx.auditLog.deleteMany({ where });
      await tx.tenantSetting.deleteMany({ where });
      await tx.tenant.deleteMany({ where: { id: { in: tenants } } });
    });
  } finally {
    await admin.$disconnect();
  }
}
