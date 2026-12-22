// Fachkatalog: TAX-CONTROL-STATUS-001
//
// `Request.dueAt` ist ein Zeitpunkt mit Uhrzeit (kein @db.Date). Gegen echtes
// PostgreSQL über die App-Rolle (RLS): Der Tagesabschluss-Loader, die
// Seitenzähler und die Abschlussvorschau ordnen eine Anforderung dem Berliner
// Kalendertag ihres Zeitpunkts zu, in jeder Sitzungszeitzone, im Winter (MEZ)
// und im Sommer (MESZ). Fixtures liegen in einem eigenen Tenant; der Test läuft
// nur mit FRISTEN_DB_TEST=1 bzw. DB_TESTS=1.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TenantContext } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';
import { loadKontrollbuchSeite } from '../kontrollbuch';
import {
  loadDailyReviewPreview,
  loadOpenDueForDailyReview,
  prepareDailyReview,
} from '../tagesabschluss';

// ADMIN ohne Einschränkung; vermeidet den Auth-Stack, die Abfragen laufen echt.
vi.mock('@/server/auth/rbac', () => ({ accessibleClientsWhereFor: async () => ({}) }));
vi.mock('@/server/container', () => ({ evidenceService: { record: vi.fn() } }));

const enabled = process.env['FRISTEN_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'FRISTEN_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) {
  for (const name of ['DATABASE_URL', 'DATABASE_APP_URL']) {
    let url: URL;
    try {
      url = new URL(process.env[name] ?? '');
    } catch {
      throw new Error(`FRISTEN_DB_TEST requires a valid ${name}.`);
    }
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.pathname.length < 2) {
      throw new Error(`FRISTEN_DB_TEST requires a PostgreSQL ${name}.`);
    }
  }
}

const ZEITZONEN = ['UTC', 'Europe/Berlin', 'America/New_York', 'Pacific/Kiritimati'] as const;
const tag = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

// [Titel, Fälligkeit (UTC), Berliner Kalendertag]
const FAELLE: ReadonlyArray<[string, string, string]> = [
  ['winter-vortag', '2026-11-30T22:59:00.000Z', '2026-11-30'], // 23:59 MEZ
  ['winter-heute-frueh', '2026-12-01T08:00:00.000Z', '2026-12-01'], // 09:00 MEZ
  ['winter-heute-kampagne', '2026-12-01T22:59:00.000Z', '2026-12-01'], // 23:59 MEZ
  ['winter-folgetag', '2026-12-01T23:30:00.000Z', '2026-12-02'], // 00:30 MEZ am 02.12.
  ['sommer-vortag', '2026-07-15T21:59:00.000Z', '2026-07-15'], // 23:59 MESZ
  ['sommer-heute-0030', '2026-07-15T22:30:00.000Z', '2026-07-16'], // 00:30 MESZ am 16.07.
  ['sommer-heute-kampagne', '2026-07-16T21:59:00.000Z', '2026-07-16'], // 23:59 MESZ
  ['sommer-folgetag', '2026-07-16T22:00:00.000Z', '2026-07-17'], // 00:00 MESZ am 17.07.
];

(enabled ? describe : describe.skip)(
  'Anforderungen nach Berliner Kalendertag gegen PostgreSQL',
  () => {
    let db: typeof import('@taxtronik/db');
    let tenantId: string;
    let staffId: string;
    const ctx = (): TenantContext => ({ tenantId, actorId: staffId, actorType: 'STAFF' });
    const session = () =>
      ({
        user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] },
      }) as unknown as StaffSession;

    beforeAll(async () => {
      db = await import('@taxtronik/db');
      tenantId = (
        await db.prismaOwner.tenant.create({
          data: { slug: `fristen-anforderung-${randomUUID()}`, name: 'Fristen-Anforderungen' },
        })
      ).id;
      staffId = (
        await db.prismaOwner.staffUser.create({
          data: {
            tenantId,
            email: `${randomUUID()}@example.test`,
            fullName: 'Fristen Testperson',
            passwordHash: 'unused',
          },
        })
      ).id;
      const clientId = (
        await db.prismaOwner.client.create({
          data: { tenantId, kind: 'JURPERS', name: 'Fristen-Testmandant GmbH' },
        })
      ).id;
      // GwG-Schranke: Anforderungen sind nur für einen aktiven Mandanten zulässig.
      const { createVerifiedLegalEntityGwgFixture } =
        await import('../../../../../../packages/db/src/__tests__/gwg-test-fixture');
      await createVerifiedLegalEntityGwgFixture(db.prismaOwner as never, {
        tenantId,
        clientId,
        verifiedBy: staffId,
      });
      await db.prismaOwner.client.update({ where: { id: clientId }, data: { allowActive: true } });
      for (const [title, dueAt] of FAELLE) {
        await db.prismaOwner.request.create({
          data: {
            tenantId,
            clientId,
            title,
            description: 'Unterlagen',
            status: 'OPEN',
            dueAt: new Date(dueAt),
            createdByStaff: staffId,
          },
        });
      }
    });

    afterAll(async () => {
      if (!db) return;
      if (tenantId) await db.prismaOwner.tenant.delete({ where: { id: tenantId } });
      await Promise.all([db.prisma.$disconnect(), db.prismaOwner.$disconnect()]);
    });

    it.each([
      ['2026-12-01', ['winter-heute-frueh', 'winter-heute-kampagne']],
      ['2026-07-16', ['sommer-heute-0030', 'sommer-heute-kampagne']],
    ] as const)(
      'Stichtag %s: heute fällig ist der Berliner Tag, überfällig alles davor',
      async (stichtagYmd, heuteErwartet) => {
        const stichtag = tag(stichtagYmd);
        // Erwartung aus den Fixtures: alle Fälle mit Berliner Tag bis zum Stichtag
        // (ältere Saison eingeschlossen, sie ist überfällig).
        const faellig = FAELLE.filter(([, , berlinTag]) => berlinTag <= stichtagYmd);
        const ueberfaellig = faellig.filter(([, , berlinTag]) => berlinTag < stichtagYmd);
        const heute = faellig
          .filter(([, , berlinTag]) => berlinTag === stichtagYmd)
          .map(([title]) => title);
        expect(heute.sort()).toEqual([...heuteErwartet].sort());

        for (const zeitzone of ZEITZONEN) {
          await db.withTenantContext(
            ctx(),
            async (tx) => {
              await tx.$queryRaw`SELECT set_config('TimeZone', ${zeitzone}, true)`;
              const entries = await loadOpenDueForDailyReview(tx, session(), stichtag);
              const prepared = prepareDailyReview(entries, stichtag);
              expect(prepared, zeitzone).toMatchObject({
                openCount: faellig.length,
                overdueCount: ueberfaellig.length,
                dueTodayCount: heute.length,
              });
              expect(prepared.snapshot.entries.map((e) => e.faelligAm).sort(), zeitzone).toEqual(
                faellig.map(([, , berlinTag]) => berlinTag).sort(),
              );

              const seite = await loadKontrollbuchSeite(tx, session(), {
                tage: 0,
                nurOffene: true,
                referenceDate: stichtag,
                seite: 1,
                seitenGroesse: 50,
                tagesabschluss: true,
              });
              expect(seite.tagesabschluss, zeitzone).toEqual({
                offen: faellig.length,
                ueberfaellig: ueberfaellig.length,
                ohneDatum: 0,
              });
              expect(seite.offen.map((e) => e.titel).sort(), zeitzone).toEqual(
                faellig.map(([title]) => title).sort(),
              );
              await expect(
                loadDailyReviewPreview(tx, session(), { heute: stichtag, tagesabschluss: null }),
              ).resolves.toEqual({
                openCount: faellig.length,
                overdueCount: ueberfaellig.length,
                dueTodayCount: heute.length,
              });
            },
            { isolationLevel: 'RepeatableRead', timeout: 60_000 },
          );
        }
      },
      120_000,
    );
  },
);
