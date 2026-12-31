// Fachkatalog: BACKUP-DRILL-INTEGRITY-001, ACCESS-TENANT-RLS-001
//
// Die Wegwerf-DB des Restore-Drills gegen PostgreSQL: Nur die Drill-Rolle kommt hinein. Eine
// Sitzung des Portals darin könnte sie nicht beenden, und die Datenbank bliebe liegen.
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { createPostgresAdapter } from '@taxtronik/db/prisma-adapter';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { rollenUrl } from '@taxtronik/db/testing/portalanmeldung';

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { dropDrillDb, recreateDrillDb } from '../backup-drill';

const adresse = (rolle: string, datenbank: string) => {
  const url = new URL(rollenUrl(rolle));
  url.pathname = `/${datenbank}`;
  return url.href;
};
async function abfrage<T>(url: string, sql: string): Promise<T[]> {
  const db = new PrismaClient({ adapter: createPostgresAdapter(url) });
  try {
    return await db.$queryRawUnsafe<T[]>(sql);
  } finally {
    await db.$disconnect();
  }
}

dbSuite('Wegwerf-DB des Restore-Drills', () => {
  const wartung = adresse('taxtronik_drill', 'postgres');
  let name: string;
  beforeEach(() => {
    name = `taxtronik_drill_${randomBytes(12).toString('hex')}`;
  });
  afterEach(() => dropDrillDb(wartung, name));

  it('öffnet nur für die Drill-Rolle und verschwindet danach', async () => {
    await recreateDrillDb(wartung, name);
    await expect(
      abfrage(adresse('taxtronik_drill', name), 'SELECT current_user::text AS wer'),
    ).resolves.toEqual([{ wer: 'taxtronik_drill' }]);
    for (const rolle of ['taxtronik_portal', 'taxtronik_app']) {
      await dbAbgewiesen(
        abfrage(adresse(rolle, name), 'SELECT 1'),
        { sqlState: '42501', meldung: `permission denied for database "${name}"` },
        rolle,
      );
    }
    await dropDrillDb(wartung, name);
    await expect(
      abfrage(wartung, `SELECT datname::text FROM pg_database WHERE datname = '${name}'`),
    ).resolves.toEqual([]);
  });

  it('entsteht auch, während jemand an der Vorlage template1 angemeldet ist', async () => {
    const vorlage = new PrismaClient({
      adapter: createPostgresAdapter(adresse('taxtronik', 'template1')),
    });
    try {
      await vorlage.$queryRaw`SELECT 1`;
      await recreateDrillDb(wartung, name);
      await expect(
        abfrage(wartung, `SELECT datname::text AS name FROM pg_database WHERE datname = '${name}'`),
      ).resolves.toEqual([{ name }]);
    } finally {
      await vorlage.$disconnect();
    }
  });
});
