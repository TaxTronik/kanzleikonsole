import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/server/auth/rbac', () => ({ accessibleClientsWhereFor: vi.fn(async () => ({})) }));
vi.mock('../access', () => ({
  assertActivePortalInboxIdentityTx: vi.fn(async () => undefined),
  assertInboxFeatureTx: vi.fn(async () => undefined),
  assertStaffInboxClientTx: vi.fn(async () => undefined),
}));

import { INBOX_STAFF_PAGE_SIZE } from '../constants';
import {
  INBOX_OWN_THREADS_LIMIT,
  listPortalInboxThreadsTx,
  listStaffInboxThreadsTx,
} from '../queries';
import {
  encodeInboxCursor,
  inboxMetadataSearch,
  parseInboxCursor,
  PORTAL_INBOX_SEARCH_CANDIDATE_LIMIT,
  STAFF_INBOX_SEARCH_CANDIDATE_LIMIT,
} from '../search';

// Fachkatalog: ACCESS-SEARCH-SCOPE-001 (Entwurf).

describe('Portal-Inbox-Suchscope', () => {
  it('verwendet im Portal nur Betreff und freigegebenen Mandantennamen', () => {
    expect(inboxMetadataSearch('4711', 'portal')).toEqual([
      { subject: { contains: '4711', mode: 'insensitive' } },
      { client: { name: { contains: '4711', mode: 'insensitive' } } },
    ]);
  });

  it('erlaubt interne Kanzleikennungen ausschließlich in der Staff-Suche', () => {
    const serialized = JSON.stringify(inboxMetadataSearch('4711', 'staff'));
    expect(serialized).toContain('datevNo');
    expect(serialized).toContain('addisonNo');
  });
});

// Review-Finding P-10: Die Staff-Suche wählt Treffer über den Trigram-Index vor
// (app.portal_inbox_staff_search_candidates_v2: die jüngsten sichtbaren Treffer
// mit allen Listenfiltern bis zur Grenze) und lädt genau diese IDs unter RLS mit
// unverändertem Filter. Welle 15: kein Rückfall auf die ungefilterte Suche mehr
// bei vielen Treffern, Zählung begrenzt, Keyset-Blättern, Hinweis bei Überlauf.
describe('Staff-Posteingangssuche mit Kandidaten', () => {
  const session = { user: { tenantId: 'tenant-1', staffId: 'staff-1' } } as never;

  function thread(index: number) {
    return {
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      clientId: 'client-1',
      subject: `Belege ${index}`,
      topic: 'GENERAL' as const,
      status: 'OPEN' as const,
      attention: 'STAFF' as const,
      assignedStaffId: null,
      // Zwei Threads je Minute: Gleichstand entscheidet die ID.
      lastMessageAt: new Date(Date.UTC(2026, 0, 1, 0, Math.floor(index / 2))),
      client: { name: 'Mandant' },
      assignedStaff: null,
    };
  }

  function makeTx(
    kandidaten: Array<{ id: string | null; ueberlauf: boolean }>,
    sichtbar: Array<ReturnType<typeof thread>> = [],
  ) {
    return {
      $queryRaw: vi.fn(async () => kandidaten),
      portalInboxThread: {
        count: vi.fn(async () => 0),
        findMany: vi.fn(async () => sichtbar),
      },
    };
  }
  const whereOf = (mock: ReturnType<typeof makeTx>['portalInboxThread']['count' | 'findMany']) =>
    (mock.mock.calls[0] as unknown as [{ where: Record<string, unknown> }])[0].where;

  const AKTIVE_MANDANTEN = {
    client: { tenantId: 'tenant-1', allowActive: true, anonymizedAt: null, mandateEndedAt: null },
  };

  beforeEach(() => vi.clearAllMocks());

  it('übergibt Begriff, Listenfilter und Grenze und lädt nur die Kandidaten unter RLS', async () => {
    const tx = makeTx(
      [
        { id: thread(1).id, ueberlauf: false },
        { id: thread(2).id, ueberlauf: false },
      ],
      [thread(1), thread(2)],
    );

    const result = await listStaffInboxThreadsTx(tx as never, session, {
      query: '  Belege 2025 ',
      scope: 'team',
      topic: 'DOCUMENTS',
      status: 'OPEN',
      attention: 'STAFF',
    });

    const [sql, ...werte] = tx.$queryRaw.mock.calls[0] as unknown as [string[], ...unknown[]];
    expect(sql.join('?')).toContain('app.portal_inbox_staff_search_candidates_v2(');
    // Derselbe normalisierte Begriff wie im Prisma-Filter, dieselben Filter, die Grenze.
    expect(werte).toEqual([
      'Belege 2025',
      'DOCUMENTS',
      'OPEN',
      'STAFF',
      'team',
      STAFF_INBOX_SEARCH_CANDIDATE_LIMIT,
    ]);
    // Genau eine Abfrage unter RLS: keine Zählung über den ganzen Tenant.
    expect(tx.portalInboxThread.count).not.toHaveBeenCalled();
    expect(tx.portalInboxThread.findMany).toHaveBeenCalledTimes(1);
    expect(whereOf(tx.portalInboxThread.findMany)).toEqual({
      id: { in: [thread(1).id, thread(2).id] },
      AND: [
        {
          tenantId: 'tenant-1',
          topic: 'DOCUMENTS',
          status: 'OPEN',
          attention: 'STAFF',
          assignedStaffId: null,
          OR: inboxMetadataSearch('Belege 2025', 'staff'),
        },
        AKTIVE_MANDANTEN,
      ],
    });
    expect(result).toMatchObject({
      total: 2,
      search: { truncated: false, cursor: null, nextCursor: null },
    });
    expect(result.items.map((item) => item.id)).toEqual([thread(2).id, thread(1).id]);
    // Offene Anlagen nur der angezeigten Vorgänge, gezählt über deren Mandanten.
    const [, ...anlagen] = tx.$queryRaw.mock.calls[1] as unknown as unknown[];
    expect(anlagen).toEqual(['tenant-1', ['client-1'], [thread(2).id, thread(1).id]]);
  });

  it.each([
    // Seite, geladene Zeilen, gezählt, Zählungen, gezeigte Seite, Gesamtzahl
    [undefined, 0, 0, 0, 1, 0],
    [1, INBOX_STAFF_PAGE_SIZE - 1, 0, 0, 1, INBOX_STAFF_PAGE_SIZE - 1],
    [-3, INBOX_STAFF_PAGE_SIZE - 1, 0, 0, 1, INBOX_STAFF_PAGE_SIZE - 1],
    [1, INBOX_STAFF_PAGE_SIZE, 120, 1, 1, 120],
    [2, INBOX_STAFF_PAGE_SIZE, 120, 1, 2, 120],
    [9, 20, 120, 1, 3, 120],
  ])(
    'zählt ohne Suche nur, wenn die erste Seite nicht alles zeigt: Seite %s mit %i Zeilen',
    async (page, zeilen, gezaehlt, zaehlungen, gezeigt, total) => {
      const tx = makeTx(
        [],
        Array.from({ length: zeilen }, (_, index) => thread(index)),
      );
      tx.portalInboxThread.count.mockResolvedValue(gezaehlt);

      const result = await listStaffInboxThreadsTx(tx as never, session, { scope: 'all', page });

      expect(tx.portalInboxThread.count).toHaveBeenCalledTimes(zaehlungen);
      expect(tx.portalInboxThread.findMany).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          skip: (gezeigt - 1) * INBOX_STAFF_PAGE_SIZE,
          take: INBOX_STAFF_PAGE_SIZE,
        }),
      );
      expect(result).toMatchObject({
        page: gezeigt,
        total,
        totalPages: Math.max(1, Math.ceil(total / INBOX_STAFF_PAGE_SIZE)),
      });
      expect(result.items).toHaveLength(zeilen);
    },
  );

  it.each([
    // Eigene Vorgänge, angefragte Seite, gezeigte Seite, erster Index der Seite
    [120, undefined, 1, 0],
    [120, 2, 2, 50],
    [120, 9, 3, 100],
    [50, 1, 1, 0],
    [INBOX_OWN_THREADS_LIMIT, 1, 1, 0],
  ])(
    'filtert %i eigene Vorgänge einmal und lädt die Seite %s über deren IDs',
    async (anzahl, page, gezeigt, ab) => {
      const alle = Array.from({ length: anzahl }, (_, index) => thread(index));
      const ids = alle.slice(ab, ab + INBOX_STAFF_PAGE_SIZE).map((row) => row.id);
      const tx = makeTx([]);
      tx.portalInboxThread.findMany
        .mockResolvedValueOnce(alle)
        .mockResolvedValueOnce(alle.filter((row) => ids.includes(row.id)));

      const result = await listStaffInboxThreadsTx(tx as never, session, { status: 'OPEN', page });

      expect(tx.portalInboxThread.count).not.toHaveBeenCalled();
      expect(whereOf(tx.portalInboxThread.findMany)).toEqual({
        AND: [
          { tenantId: 'tenant-1', status: 'OPEN', assignedStaffId: 'staff-1' },
          AKTIVE_MANDANTEN,
        ],
      });
      expect(tx.portalInboxThread.findMany).toHaveBeenCalledTimes(2);
      expect(tx.portalInboxThread.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ where: { tenantId: 'tenant-1', id: { in: ids } } }),
      );
      expect(result.items.map((item) => item.id)).toEqual(ids);
      expect(result).toMatchObject({ page: gezeigt, total: anzahl });
    },
  );

  it('zählt sehr viele eigene Vorgänge in der Datenbank', async () => {
    const tx = makeTx([]);
    tx.portalInboxThread.findMany
      .mockResolvedValueOnce(
        Array.from({ length: INBOX_OWN_THREADS_LIMIT + 1 }, (_, index) => thread(index)),
      )
      .mockResolvedValueOnce(
        Array.from({ length: INBOX_STAFF_PAGE_SIZE }, (_, index) => thread(index)),
      );
    tx.portalInboxThread.count.mockResolvedValue(5_000);

    const result = await listStaffInboxThreadsTx(tx as never, session, {});

    expect(result).toMatchObject({ page: 1, total: 5_000, totalPages: 100 });
    expect(result.items).toHaveLength(INBOX_STAFF_PAGE_SIZE);
  });

  it('übergibt ohne Filter NULL und „Meine Arbeit“ als Standardbereich', async () => {
    const tx = makeTx([]);
    await listStaffInboxThreadsTx(tx as never, session, { query: 'Belege' });
    const [, ...werte] = tx.$queryRaw.mock.calls[0] as unknown as [string[], ...unknown[]];
    expect(werte).toEqual(['Belege', null, null, null, 'mine', STAFF_INBOX_SEARCH_CANDIDATE_LIMIT]);
  });

  it('meldet einen Überlauf, statt ohne Vorauswahl zu suchen', async () => {
    const tx = makeTx(
      [
        { id: thread(1).id, ueberlauf: false },
        { id: null, ueberlauf: true },
      ],
      [thread(1)],
    );

    const result = await listStaffInboxThreadsTx(tx as never, session, {
      query: 'e',
      scope: 'all',
    });

    expect(whereOf(tx.portalInboxThread.findMany)).toEqual({
      id: { in: [thread(1).id] },
      AND: [{ tenantId: 'tenant-1', OR: inboxMetadataSearch('e', 'staff') }, AKTIVE_MANDANTEN],
    });
    expect(result.search).toMatchObject({
      truncated: true,
      limit: STAFF_INBOX_SEARCH_CANDIDATE_LIMIT,
    });
  });

  it('liefert ohne Kandidaten keine Treffer und fragt die Liste nicht ab', async () => {
    const tx = makeTx([]);

    const result = await listStaffInboxThreadsTx(tx as never, session, {
      query: 'Zylinderkopf',
      scope: 'all',
    });

    expect(tx.portalInboxThread.findMany).not.toHaveBeenCalled();
    expect(result).toMatchObject({ items: [], total: 0, search: { truncated: false } });
  });

  it('blättert per Keyset (letzte Aktivität, ID) ohne Lücken und Doppelte', async () => {
    const rows = Array.from({ length: 120 }, (_, index) => thread(index));
    // Stufe 2 liefert in beliebiger Reihenfolge; die Liste sortiert selbst.
    const shuffled = [...rows].sort((a, b) => (a.subject < b.subject ? -1 : 1));
    const erwartet = [...rows].reverse().map((row) => row.id);
    const kandidaten = rows.map((row) => ({ id: row.id, ueberlauf: false }));

    const seen: string[] = [];
    let cursor: string | undefined;
    const cursors: Array<string | null> = [];
    for (let page = 0; page < 5; page++) {
      const tx = makeTx(kandidaten, shuffled);
      const result = await listStaffInboxThreadsTx(tx as never, session, {
        query: 'Belege',
        scope: 'all',
        ...(cursor ? { cursor } : {}),
      });
      expect(result.total).toBe(120);
      seen.push(...result.items.map((item) => item.id));
      cursors.push(result.search!.cursor);
      cursor = result.search!.nextCursor ?? undefined;
      if (!cursor) break;
    }
    expect(seen).toEqual(erwartet);
    expect(cursors).toHaveLength(3);
    expect(cursors[0]).toBeNull();
    expect(cursors[1]).toBe(encodeInboxCursor(thread(70)));
  });

  it('beginnt bei ungültigem Cursor auf der ersten Seite', async () => {
    for (const cursor of [
      '',
      'abc',
      '123_nicht-uuid',
      `-1_${thread(1).id}`,
      `1_${thread(1).id}x`,
    ]) {
      const tx = makeTx([{ id: thread(1).id, ueberlauf: false }], [thread(1)]);
      const result = await listStaffInboxThreadsTx(tx as never, session, {
        query: 'Belege',
        scope: 'all',
        cursor,
      });
      expect(result.search?.cursor, cursor).toBeNull();
      expect(result.items.map((item) => item.id)).toEqual([thread(1).id]);
    }
    expect(parseInboxCursor(encodeInboxCursor(thread(3)))).toEqual({
      lastMessageAt: thread(3).lastMessageAt,
      id: thread(3).id,
    });
  });

  it('fragt ohne Suchbegriff keine Kandidaten ab', async () => {
    const ohneBegriff = makeTx([]);
    await listStaffInboxThreadsTx(ohneBegriff as never, session, { query: '   ', scope: 'all' });
    expect(ohneBegriff.$queryRaw).not.toHaveBeenCalled();
    expect(whereOf(ohneBegriff.portalInboxThread.findMany)).not.toHaveProperty('id');
  });
});

// Review-Finding P-10, Welle 15: Die Portalsuche wählt Treffer über
// app.portal_inbox_contact_search_candidates vor (Mandant nur aus dem Kontakt
// des Kontexts) und prüft genau diese IDs unter RLS mit unverändertem Filter.
describe('Portalsuche im Posteingang mit Kandidaten', () => {
  const actor = { tenantId: 'tenant-1', clientId: 'client-1', contactId: 'contact-1' };

  function thread(index: number) {
    return {
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      lastMessageAt: new Date(Date.UTC(2026, 0, 1, 0, index)),
    };
  }
  function fullRow(index: number) {
    return {
      ...thread(index),
      clientId: 'client-1',
      subject: `Belege ${index}`,
      topic: 'GENERAL' as const,
      status: 'OPEN' as const,
      attention: 'STAFF' as const,
      assignedStaffId: null,
      client: { name: 'Mandant' },
      assignedStaff: null,
      reads: [],
    };
  }

  function makePortalTx(
    kandidaten: Array<{ id: string | null; ueberlauf: boolean }>,
    sichtbar: Array<ReturnType<typeof thread>>,
  ) {
    // Prüfung (nur ID und Aktivität) liefert die sichtbaren Kandidaten, die
    // Seitenabfrage (mit Lesestand) die angefragten Threads vollständig.
    const findMany = vi.fn(
      async (args: { where: { id?: { in: string[] } }; select: { reads?: unknown } }) =>
        args.select.reads
          ? (args.where.id?.in ?? []).map((id) => fullRow(Number(id.slice(-12))))
          : sichtbar,
    );
    return {
      $queryRaw: vi.fn(async () => kandidaten),
      portalInboxThread: { count: vi.fn(async () => 0), findMany },
    };
  }

  beforeEach(() => vi.clearAllMocks());

  it('übergibt Begriff und Filter, prüft die Kandidaten unter RLS und lädt nur die Seite', async () => {
    const rows = Array.from({ length: 60 }, (_, index) => thread(index));
    const tx = makePortalTx(
      rows.map((row) => ({ id: row.id, ueberlauf: false })),
      [...rows].reverse(),
    );

    const result = await listPortalInboxThreadsTx(tx as never, actor, {
      query: '  Belege ',
      topic: 'DOCUMENTS',
      status: 'OPEN',
      page: 2,
    });

    const [sql, ...werte] = tx.$queryRaw.mock.calls[0] as unknown as [string[], ...unknown[]];
    expect(sql.join('?')).toContain('app.portal_inbox_contact_search_candidates(');
    // Kein Tenant, Mandant oder Kontakt als Parameter: die Funktion nimmt sie aus dem Kontext.
    expect(werte).toEqual([
      'Belege',
      'DOCUMENTS',
      'OPEN',
      null,
      PORTAL_INBOX_SEARCH_CANDIDATE_LIMIT,
    ]);
    expect(tx.portalInboxThread.count).not.toHaveBeenCalled();
    const [pruefung, seite] = tx.portalInboxThread.findMany.mock.calls.map(
      (call) => (call as unknown as [{ where: Record<string, unknown>; select: object }])[0],
    );
    const where = {
      tenantId: 'tenant-1',
      clientId: 'client-1',
      topic: 'DOCUMENTS',
      status: 'OPEN',
      OR: inboxMetadataSearch('Belege', 'portal'),
    };
    expect(pruefung).toEqual({
      where: { ...where, id: { in: rows.map((row) => row.id) } },
      select: { id: true, lastMessageAt: true },
    });
    // Seite 2 (Threads 34 bis 10, neueste zuerst) mit Lesestand des Kontakts.
    const seitenIds = rows
      .slice(10, 35)
      .reverse()
      .map((row) => row.id);
    expect(seite?.where).toEqual({ ...where, id: { in: seitenIds } });
    expect(seite?.select).toMatchObject({ reads: { where: { contactId: 'contact-1' } } });
    expect(result).toMatchObject({
      page: 2,
      total: 60,
      totalPages: 3,
      portalSearch: { truncated: false, limit: PORTAL_INBOX_SEARCH_CANDIDATE_LIMIT },
    });
    expect(result.items.map((item) => item.id)).toEqual(seitenIds);
  });

  it('meldet einen Überlauf und begrenzt die Seitenzahl auf die geprüften Treffer', async () => {
    const rows = Array.from({ length: 3 }, (_, index) => thread(index));
    const tx = makePortalTx(
      [...rows.map((row) => ({ id: row.id, ueberlauf: false })), { id: null, ueberlauf: true }],
      rows,
    );

    const result = await listPortalInboxThreadsTx(tx as never, actor, { query: 'e', page: 9 });

    expect(result).toMatchObject({
      page: 1,
      total: 3,
      totalPages: 1,
      portalSearch: { truncated: true },
    });
  });

  it('liefert ohne Kandidaten keine Treffer und fragt die Liste nicht ab', async () => {
    const tx = makePortalTx([], []);
    const result = await listPortalInboxThreadsTx(tx as never, actor, { query: 'Zylinderkopf' });
    expect(tx.portalInboxThread.findMany).not.toHaveBeenCalled();
    expect(result).toMatchObject({ items: [], total: 0, portalSearch: { truncated: false } });
  });

  it('fragt ohne Suchbegriff keine Kandidaten ab (unveränderte Liste)', async () => {
    const tx = makePortalTx([], []);
    await listPortalInboxThreadsTx(tx as never, actor, { query: '   ' });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(
      (tx.portalInboxThread.count.mock.calls[0] as unknown as [{ where: unknown }])[0].where,
    ).toEqual({ tenantId: 'tenant-1', clientId: 'client-1' });
  });
});
