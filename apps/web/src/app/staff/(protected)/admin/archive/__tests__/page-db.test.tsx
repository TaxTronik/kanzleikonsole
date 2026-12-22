// Fachkatalog: AUDIT-ARCHIVE-001
//
// Archivübersicht gegen PostgreSQL als Rolle taxtronik_app: Die Summen gelten
// für alle Segmente, auch wenn die Tabelle nur die letzten zeigt, und „offen“
// zählt vorhandene Einträge der Kanzlei. Audit-IDs vergibt eine gemeinsame
// Sequenz; Einträge anderer Kanzleien und zurückgerollte Vorgänge hinterlassen
// Lücken, eine ID-Differenz ist deshalb keine Anzahl.
import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '@taxtronik/db/prisma-adapter';
import { auditFixturesEntfernen } from '@taxtronik/db/testing/audit-aufraeumen';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import { env } from '@taxtronik/config';

// Lokal per AUDIT_ARCHIVE_PAGE_DB_TEST=1, im db-Job per DB_TESTS=1. In CI
// scheitert die Suite ohne Opt-in, statt still übersprungen zu werden.
const enabled =
  process.env['AUDIT_ARCHIVE_PAGE_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('AUDIT_ARCHIVE_PAGE_DB_TEST=1 oder DB_TESTS=1 fehlt.');
}

const session = vi.hoisted(() => ({ tenantId: '', staffId: '' }));
vi.mock('@/server/auth/staff-page', () => ({
  requireStaffPage: async () => ({ user: { ...session } }),
}));

import AuditArchivePage from '../page';

const SEGMENTS = 53;
const ENTRIES_PER_SEGMENT = 7;
const MIB = 1024 * 1024;

(enabled ? describe : describe.skip)('Archivübersicht (PostgreSQL)', () => {
  const service = new EvidenceService(new LocalTimestampAdapter());
  let owner: InstanceType<typeof PrismaClient>;
  let tenantId: string;
  let otherTenantId: string;

  async function record(tenant: string, count: number): Promise<bigint> {
    return owner.$transaction(async (tx) => {
      let id = 0n;
      for (let i = 0; i < count; i++) {
        const row = await service.record(tx, {
          tenantId: tenant,
          actorType: 'SYSTEM',
          actorId: null,
          action: 'test.archivseite',
          resourceType: 'test',
          after: { i },
        });
        id = row.id;
      }
      return id;
    });
  }

  beforeAll(async () => {
    owner = new PrismaClient({
      adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
    });
    const tenants = await Promise.all(
      ['eigene', 'andere'].map((label) =>
        owner.tenant.create({
          data: { slug: `archivseite-${label}-${randomUUID()}`, name: 'Archivseiten-Test' },
        }),
      ),
    );
    tenantId = tenants[0]!.id;
    otherTenantId = tenants[1]!.id;
    Object.assign(session, { tenantId, staffId: randomUUID() });
  });
  afterAll(async () => {
    await owner.$disconnect();
    await auditFixturesEntfernen([tenantId, otherTenantId]);
  });

  /** Lückenlose Segmente bis einschließlich `lastId`, jedes 1 MiB groß. */
  async function archive(tenant: string, lastId: bigint, count: number): Promise<void> {
    await owner.auditArchive.createMany({
      data: Array.from({ length: count }, (_, i) => {
        const to = lastId - BigInt(count - 1 - i) * 10n;
        return {
          tenantId: tenant,
          fromAuditId: to - 9n,
          toAuditId: to,
          fromOccurredAt: new Date('2026-01-01T00:00:00Z'),
          toOccurredAt: new Date('2026-01-02T00:00:00Z'),
          entryCount: ENTRIES_PER_SEGMENT,
          firstPrevHash: Buffer.alloc(32, 1),
          lastThisHash: Buffer.alloc(32, 2),
          fileSha256: Buffer.alloc(32, 3),
          fileSizeBytes: BigInt(MIB),
          storageBucket: 'test',
          storageKey: `test/${tenant}/${i}.ndjson`,
          tsaStatus: 'PENDING',
        };
      }),
    });
  }

  async function page(): Promise<{ html: string; cards: string[] }> {
    const html = renderToStaticMarkup(await AuditArchivePage());
    const cards = [...html.matchAll(/<p class="text-3xl[^"]*">([^<]*)<\/p>/g)].map((m) => m[1]!);
    return { html, cards };
  }

  it('nennt das eingestellte Mindestalter der Auslagerung', async () => {
    const vorgabe = env.AUDIT_ARCHIVE_MIN_AGE_DAYS;
    try {
      for (const [tage, text] of [
        [30, 'älter als 30 Tage '],
        [1, 'älter als 1 Tag '],
      ] as const) {
        env.AUDIT_ARCHIVE_MIN_AGE_DAYS = tage;
        const { html } = await page();
        // Einleitung und Hinweis der leeren Tabelle.
        expect(html.split(text)).toHaveLength(3);
        expect(html).not.toContain('90 Tage');
      }
    } finally {
      env.AUDIT_ARCHIVE_MIN_AGE_DAYS = vorgabe;
    }
  });

  it('zählt ohne Archiv alle vorhandenen Einträge der Kanzlei als offen', async () => {
    await record(otherTenantId, 4);
    await record(tenantId, 2);
    expect((await page()).cards).toEqual(['0', '0', '2']);
  });

  it('summiert alle Segmente und zählt offene Einträge trotz Lücken in den IDs', async () => {
    const lastArchived = await record(tenantId, 1);
    await archive(tenantId, lastArchived, SEGMENTS);
    await record(otherTenantId, 5);
    await archive(otherTenantId, lastArchived, 2);
    await record(tenantId, 3);

    const { html, cards } = await page();
    expect(cards).toEqual([String(SEGMENTS), String(SEGMENTS * ENTRIES_PER_SEGMENT), '3']);
    expect(html).toContain(`${SEGMENTS} Segmente · ${SEGMENTS} MB gesamt`);
    expect(html).toContain('Tabelle: die letzten 50');
    expect(html.match(/<tr class="hover/g)).toHaveLength(50);
  });
});
