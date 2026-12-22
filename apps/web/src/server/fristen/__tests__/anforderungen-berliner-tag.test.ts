// Fachkatalog: TAX-CONTROL-STATUS-001
//
// `Request.dueAt` ist ein Zeitpunkt mit Uhrzeit (kein @db.Date). Eine
// Anforderung gehört zu dem Berliner Kalendertag, in den ihr Zeitpunkt fällt:
// „heute fällig“ ist [Tagesbeginn Berlin, Tagesbeginn des Folgetags Berlin),
// „überfällig“ liegt davor. Geprüft an allen Einstiegen der Kontrollsicht
// (Tagesabschluss, Abschlussvorschau, vollständige Sicht, Seitenansicht,
// Einordnung) mit einem Speicher-Modell, das die Fälligkeitsgrenzen der
// tatsächlich erzeugten Prisma-Filter auswertet. Die Quellen mit reinen
// Kalenderdaten behalten ihre UTC-Mitternachtsgrenzen.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ record: vi.fn() }));

vi.mock('@/server/auth/rbac', () => ({ accessibleClientsWhereFor: async () => ({}) }));
vi.mock('@/server/container', () => ({ evidenceService: { record: mocks.record } }));

import { bucketFor, faelligkeitstag, type FristEintrag } from '../eintrag';
import { loadKontrollbuch, loadKontrollbuchSeite } from '../kontrollbuch';
import {
  createDailyReviewTx,
  loadDailyReviewPreview,
  loadOpenDueForDailyReview,
  prepareDailyReview,
} from '../tagesabschluss';

interface Grenze {
  lt?: Date;
  lte?: Date;
  gte?: Date;
  not?: null;
}
interface Where {
  dueAt?: Grenze;
  AND?: Where[];
  OR?: Where[];
  status?: unknown;
}

function inGrenze(dueAt: Date, g: Grenze | undefined): boolean {
  if (!g) return true;
  const t = dueAt.getTime();
  if (g.lt && !(t < g.lt.getTime())) return false;
  if (g.lte && !(t <= g.lte.getTime())) return false;
  if (g.gte && !(t >= g.gte.getTime())) return false;
  return true;
}

/** Wertet die Fälligkeitsgrenzen des offenen Zweigs aus (alle Fixtures sind OPEN). */
function passt(dueAt: Date, where: Where): boolean {
  if (where.status === 'CLOSED') return false;
  if (!inGrenze(dueAt, where.dueAt)) return false;
  if (where.AND && !where.AND.every((teil) => passt(dueAt, teil))) return false;
  if (where.OR && where.OR.some((teil) => 'dueAt' in teil)) {
    return where.OR.some((teil) => passt(dueAt, teil));
  }
  return true;
}

function anforderung(id: string, dueAt: string) {
  return {
    id,
    clientId: 'client-1',
    title: `Unterlagen ${id}`,
    dueAt: new Date(dueAt),
    status: 'OPEN',
    closedAt: null,
    closedByStaff: null,
    client: { name: 'Muster GmbH' },
  };
}

function createTx(anforderungen: Array<ReturnType<typeof anforderung>>) {
  const leer = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
    groupBy: vi.fn().mockResolvedValue([]),
  });
  return {
    $queryRaw: vi.fn().mockResolvedValue([]),
    taxDeadline: leer(),
    taxNotice: leer(),
    clientReminder: leer(),
    request: {
      findMany: vi.fn(async ({ where }: { where: Where }) =>
        anforderungen.filter((r) => passt(r.dueAt, where)),
      ),
      count: vi.fn(
        async ({ where }: { where: Where }) =>
          anforderungen.filter((r) => passt(r.dueAt, where)).length,
      ),
      groupBy: vi.fn(async ({ where }: { where: Where }) =>
        anforderungen
          .filter((r) => passt(r.dueAt, where))
          .map((r) => ({ dueAt: r.dueAt, _count: { _all: 1 } })),
      ),
    },
    clientResponsibility: { findMany: vi.fn().mockResolvedValue([]) },
    staffUser: { findMany: vi.fn().mockResolvedValue([]) },
    deadlineDailyReview: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'review-1',
        snapshotAt: new Date('2026-12-01T16:00:00.000Z'),
        reviewedAt: new Date('2026-12-01T16:00:01.000Z'),
        ...data,
      })),
    },
  };
}

const session = {} as never;
const WINTER = new Date('2026-12-01T00:00:00.000Z');
const SOMMER = new Date('2026-07-16T00:00:00.000Z');

// Berlin (MEZ, UTC+1): 30.11. 23:59 Uhr, 01.12. 09:00 Uhr, 01.12. 23:59 Uhr,
// 02.12. 00:30 Uhr.
const winterBestand = () => [
  anforderung('vortag', '2026-11-30T22:59:00.000Z'),
  anforderung('heute-frueh', '2026-12-01T08:00:00.000Z'),
  anforderung('heute-kampagne', '2026-12-01T22:59:00.000Z'),
  anforderung('folgetag', '2026-12-01T23:30:00.000Z'),
];

// Berlin (MESZ, UTC+2): 15.07. 23:59 Uhr, 16.07. 00:30 Uhr, 16.07. 23:59 Uhr,
// 17.07. 00:00 Uhr.
const sommerBestand = () => [
  anforderung('vortag', '2026-07-15T21:59:00.000Z'),
  anforderung('heute-0030', '2026-07-15T22:30:00.000Z'),
  anforderung('heute-kampagne', '2026-07-16T21:59:00.000Z'),
  anforderung('folgetag', '2026-07-16T22:00:00.000Z'),
];

describe('Anforderungen im Tagesabschluss nach Berliner Kalendertag', () => {
  beforeEach(() => vi.clearAllMocks());

  it('Winter: der Abschluss enthält die heute mit Uhrzeit fälligen Anforderungen', async () => {
    const tx = createTx(winterBestand());

    const review = await createDailyReviewTx(tx as never, {
      tenantId: 'tenant-1',
      staffId: 'staff-1',
      session,
      escalationNote: 'Rückruf veranlasst',
      reviewDate: WINTER,
    });

    expect(review).toMatchObject({ openCount: 3, overdueCount: 1, dueTodayCount: 2 });
    const data = tx.deadlineDailyReview.create.mock.calls[0]![0].data as unknown as {
      entriesSnapshot: { entries: Array<{ id: string; faelligAm: string }> };
    };
    expect(data.entriesSnapshot.entries.map((e) => [e.id, e.faelligAm])).toEqual([
      ['vortag', '2026-11-30'],
      ['heute-frueh', '2026-12-01'],
      ['heute-kampagne', '2026-12-01'],
    ]);
  });

  it('verlangt die Eskalationsnotiz, wenn nur eine um 23:59 Uhr Berlin fällige Anforderung offen ist', async () => {
    const tx = createTx([anforderung('heute-kampagne', '2026-12-01T22:59:00.000Z')]);

    await expect(
      createDailyReviewTx(tx as never, {
        tenantId: 'tenant-1',
        staffId: 'staff-1',
        session,
        escalationNote: null,
        reviewDate: WINTER,
      }),
    ).rejects.toThrow(/Eskalationsnotiz/);
    expect(tx.deadlineDailyReview.create).not.toHaveBeenCalled();
  });

  it('Sommer: 00:30 Uhr Berlin (Vortag 22:30Z) ist heute fällig, nicht überfällig', async () => {
    const tx = createTx(sommerBestand());

    const entries = await loadOpenDueForDailyReview(tx as never, session, SOMMER);
    const prepared = prepareDailyReview(entries, SOMMER);

    expect(prepared).toMatchObject({ openCount: 3, overdueCount: 1, dueTodayCount: 2 });
    expect(prepared.snapshot.entries.map((e) => [e.id, e.faelligAm])).toEqual([
      ['vortag', '2026-07-15'],
      ['heute-0030', '2026-07-16'],
      ['heute-kampagne', '2026-07-16'],
    ]);
  });

  it.each([
    ['Winter', WINTER, winterBestand],
    ['Sommer', SOMMER, sommerBestand],
  ] as const)(
    '%s: Seitenzähler und Abschlussvorschau stimmen mit dem Abschluss überein',
    async (_name, stichtag, bestand) => {
      const tx = createTx(bestand());

      const seite = await loadKontrollbuchSeite(tx as never, session, {
        tage: 30,
        nurOffene: true,
        referenceDate: stichtag,
        seite: 1,
        seitenGroesse: 50,
        tagesabschluss: true,
      });

      expect(seite.offenGesamt).toBe(4);
      expect(seite.ueberfaellig).toBe(1);
      expect(seite.tagesabschluss).toEqual({ offen: 3, ueberfaellig: 1, ohneDatum: 0 });
      // Ohne mitgelieferte Zähler: Zählabfragen im Abschlussumfang.
      await expect(
        loadDailyReviewPreview(tx as never, session, { heute: stichtag, tagesabschluss: null }),
      ).resolves.toEqual({ openCount: 3, overdueCount: 1, dueTodayCount: 2 });
      // Einordnung der Seite: Kalendertag in Berlin, nicht in UTC.
      expect(
        seite.offen.map((e) => [e.id.split('-')[0], bucketFor(faelligkeitstag(e), stichtag)]),
      ).toEqual([
        ['vortag', 'UEBERFAELLIG'],
        ['heute', 'HEUTE'],
        ['heute', 'HEUTE'],
        ['folgetag', 'DIESE_WOCHE'],
      ]);
    },
  );

  it('begrenzt Horizont und Rückschau der vollständigen Sicht auf Berliner Tagesgrenzen', async () => {
    const tx = createTx([]);

    await loadKontrollbuch(tx as never, session, { tage: 30, referenceDate: WINTER });

    const where = tx.request.findMany.mock.calls[0]![0].where as Where;
    // Offen: bis zum Ende des 31.12. Berlin; erledigt: ab Beginn des 01.11. Berlin.
    const bis = new Date('2026-12-31T23:00:00.000Z');
    expect(where.OR).toEqual([
      expect.objectContaining({ dueAt: { lt: bis } }),
      expect.objectContaining({
        status: 'CLOSED',
        dueAt: { gte: new Date('2026-10-31T23:00:00.000Z'), lt: bis },
      }),
    ]);
    // Reine Kalenderdaten (@db.Date) behalten UTC-Mitternacht einschließlich Horizont.
    const horizont = new Date('2026-12-31T00:00:00.000Z');
    expect(tx.taxDeadline.findMany.mock.calls[0]![0].where.OR[0]).toMatchObject({
      dueDate: { lte: horizont },
    });
    expect(tx.clientReminder.findMany.mock.calls[0]![0].where.AND[1].OR[0]).toMatchObject({
      dueDate: { lte: horizont },
    });
  });

  it('Sommerzeit-Umstellung: der Tag der Umstellung beginnt um 23:00Z und endet um 22:00Z', async () => {
    const tx = createTx([
      anforderung('heute-beginn', '2026-03-28T23:00:00.000Z'), // 29.03. 00:00 MEZ
      anforderung('heute-ende', '2026-03-29T21:59:00.000Z'), // 29.03. 23:59 MESZ
      anforderung('folgetag', '2026-03-29T22:00:00.000Z'), // 30.03. 00:00 MESZ
    ]);
    const stichtag = new Date('2026-03-29T00:00:00.000Z');

    const prepared = prepareDailyReview(
      await loadOpenDueForDailyReview(tx as never, session, stichtag),
      stichtag,
    );

    expect(prepared).toMatchObject({ openCount: 2, overdueCount: 0, dueTodayCount: 2 });
  });
});

describe('faelligkeitstag', () => {
  const eintrag = (quelle: FristEintrag['quelle'], faelligAm: string) =>
    ({ quelle, faelligAm: new Date(faelligAm) }) as FristEintrag;

  it('Anforderung: Berliner Kalendertag des Zeitpunkts als UTC-Mitternacht', () => {
    expect(faelligkeitstag(eintrag('ANFORDERUNG', '2026-12-01T23:30:00.000Z'))).toEqual(
      new Date('2026-12-02T00:00:00.000Z'),
    );
    expect(faelligkeitstag(eintrag('ANFORDERUNG', '2026-07-15T22:30:00.000Z'))).toEqual(
      new Date('2026-07-16T00:00:00.000Z'),
    );
    expect(faelligkeitstag(eintrag('ANFORDERUNG', '2026-12-01T22:59:00.000Z'))).toEqual(
      new Date('2026-12-01T00:00:00.000Z'),
    );
  });

  it('Quellen mit Kalenderdatum bleiben beim gespeicherten Tag', () => {
    for (const quelle of [
      'STEUERTERMIN',
      'EINSPRUCHSFRIST',
      'KLAGEFRIST',
      'WIEDERVORLAGE',
    ] as const) {
      expect(faelligkeitstag(eintrag(quelle, '2026-12-01T00:00:00.000Z')), quelle).toEqual(
        new Date('2026-12-01T00:00:00.000Z'),
      );
    }
  });
});
