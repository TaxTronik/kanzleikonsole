// Fachkatalog: TAX-CONTROL-STATUS-001, AUDIT-HASH-CHAIN-001
//
// Tagesabschluss gegen PostgreSQL, während andere Vorgänge derselben Kanzlei Protokoll
// schreiben. Der Abschluss liest mit festem Snapshot; schreibt vor seinem eigenen
// Protokolleintrag ein anderer, weist der eindeutige Kettenindex ihn ab. Nach drei
// Versuchen kommt dieser Konflikt als Eindeutigkeitsfehler in der Aktion an.
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import {
  createInboxDbFixture,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';

const h = vi.hoisted(() => ({ staff: null as unknown }));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.staff }));
vi.mock('@/server/rate-limit', async (original) => ({
  ...(await original<typeof import('@/server/rate-limit')>()),
  checkStaffExportLimit: async () => ({ ok: true }),
}));

import { prisma } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { evidenceService } from '@/server/container';
import { NextRequest } from 'next/server';
import { GET as fristenExport } from '@/app/api/staff/fristen/export/route';
import { GET as gwgExport } from '@/app/api/staff/gwg/export/route';
import { SNAPSHOT_CONFLICT_MESSAGE } from '@/server/actions/to-action-error';
import { completeDailyReviewAction } from '../actions';

const ABSCHLUSS = 'fristen.daily_review.complete';
const schreibe = evidenceService.record.bind(evidenceService);

dbSuite('Tagesabschluss bei gleichzeitigem Protokoll', () => {
  let f: InboxDbFixture;
  let versuche = 0;

  /** Vor den ersten `anzahl` Protokolleinträgen des Vorgangs schreibt ein anderer. */
  function ueberholen(anzahl: number, vorgang = ABSCHLUSS): void {
    vi.spyOn(evidenceService, 'record').mockImplementation(async (tx, ereignis) => {
      if (ereignis.action === vorgang) {
        versuche += 1;
        if (versuche <= anzahl) {
          await owner.$transaction((andere) =>
            schreibe(andere, {
              tenantId: f.tenantId,
              actorType: 'SYSTEM',
              actorId: null,
              action: 'test.parallel',
              resourceType: 'test',
              resourceId: String(versuche),
            }),
          );
        }
      }
      return schreibe(tx, ereignis);
    });
  }

  const abschliessen = () => {
    const formular = new FormData();
    formular.set('escalationNote', 'Fristen durchgesehen.');
    return completeDailyReviewAction(null, formular);
  };
  const abschluesse = () => owner.deadlineDailyReview.count({ where: { tenantId: f.tenantId } });

  beforeEach(async () => {
    vi.restoreAllMocks();
    versuche = 0;
    f = await createInboxDbFixture(owner);
    h.staff = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
  });
  afterAll(() => Promise.all([owner.$disconnect(), prisma.$disconnect()]));

  it('gelingt, wenn ihn ein anderer Vorgang zweimal überholt', async () => {
    ueberholen(2);
    expect(await abschliessen()).toMatchObject({ ok: true });
    expect(await abschluesse()).toBe(1);
  });

  it('nennt einen nicht geschriebenen Abschluss nicht „bereits dokumentiert“', async () => {
    ueberholen(3);
    const ergebnis = await abschliessen();
    expect(await abschluesse()).toBe(ergebnis.ok ? 1 : 0);
    expect(ergebnis.error ?? '').not.toContain('bereits dokumentiert');
    expect(ergebnis).toMatchObject({ ok: false, error: SNAPSHOT_CONFLICT_MESSAGE });
  });

  it.each([
    ['Fristen', 'fristen.export.csv', fristenExport],
    ['GwG-Kontrollliste', 'gwg.control.export.xlsx', gwgExport],
  ])(
    'Export %s nennt den Konflikt statt eines Serverfehlers',
    async (_was, vorgang, exportieren) => {
      const abrufen = () => exportieren(new NextRequest('https://kanzlei.example/api/export'));
      ueberholen(3, vorgang);
      const gescheitert = await abrufen();
      expect(gescheitert.status).toBe(409);
      expect(await gescheitert.json()).toEqual({ error: SNAPSHOT_CONFLICT_MESSAGE });
      expect((await abrufen()).status).toBe(200);
    },
  );

  it('meldet einen wirklich vorhandenen Abschluss weiter als bereits dokumentiert', async () => {
    expect(await abschliessen()).toMatchObject({ ok: true });
    expect(await abschliessen()).toMatchObject({
      ok: false,
      error: 'Die Abschlusskontrolle für heute wurde bereits dokumentiert.',
    });
    expect(await abschluesse()).toBe(1);
  });
});
