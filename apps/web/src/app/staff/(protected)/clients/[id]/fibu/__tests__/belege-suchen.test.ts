// Fachkatalog: FIBU-DIENST-001
// Fachkatalog: FIBU-NACHWEIS-001
//
// Belegsuche der Werkbank (_aktionen/belege.ts): fibu blättert nach Eingangstag und
// Referenz, die Konsole sucht nach dem Titel und nennt nur Belege, die sie selbst an
// fibu gebunden hat. Die Aktion liest nur; Gate und Mandantenzugriff prüft
// server/fibu/__tests__/aktion.test.ts.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  specs: [] as Array<{ nurLesen?: boolean; mandantId: string | null }>,
  query: vi.fn(),
  antwort: {} as Record<string, unknown>,
  findMany: vi.fn(),
  count: vi.fn(),
}));

const tx = vi.hoisted(() => ({
  fibuDocumentReference: {
    findMany: (...args: unknown[]) => h.findMany(...args) as unknown,
    count: (...args: unknown[]) => h.count(...args) as unknown,
  },
}));

vi.mock('server-only', () => ({}));
vi.mock('@taxtronik/db/tenant-context', () => ({
  withTenantContext: async (_ctx: unknown, fn: (tx: unknown) => unknown) => fn(tx),
}));
vi.mock('@/server/fibu/aktion', () => ({
  fibuKanzleiAktion: async (spec: {
    mandantId: string | null;
    nurLesen?: boolean;
    parse: () => { ok: boolean; data?: unknown };
    vorbereiten: (tx: unknown, k: unknown, data: unknown) => Promise<unknown>;
    aufruf: (dienst: unknown, data: unknown, vorbereitet: unknown) => Promise<object>;
  }) => {
    h.specs.push(spec);
    const geparst = spec.parse();
    if (!geparst.ok) return geparst;
    const vorbereitet = await spec.vorbereiten(
      tx,
      { g: { tenantId: 'tenant-a', ctx: { tenantId: 'tenant-a' } }, mandantId: spec.mandantId },
      geparst.data,
    );
    const dienst = {
      rufe: async (endpunkt: { name: string }, eingabe: { query: unknown }) => {
        h.query(endpunkt.name, eingabe.query);
        return { daten: h.antwort, requestId: null };
      },
    };
    return { ok: true, ...(await spec.aufruf(dienst, geparst.data, vorbereitet)) };
  },
}));

import { belegeSuchenAction } from '../_aktionen/belege';

const MANDANT = '11111111-1111-4111-8111-111111111111';
const DOK_A = '66666666-6666-4666-8666-666666666661';
const DOK_B = '66666666-6666-4666-8666-666666666662';
const DOK_C = '66666666-6666-4666-8666-666666666663';

const beleg = (dokumentId: string, mehr = {}) => ({
  beleg: { dokumentId, versionId: dokumentId, sha256: 'a'.repeat(64) },
  documentType: 'INVOICE',
  logicalReference: null,
  receivedAt: '2026-12-01T08:00:00.000Z',
  allocations: 0,
  postedAllocations: 0,
  matches: [],
  ...mehr,
});
const bindung = (id: string, title: string, deletedAt: Date | null = null) => ({
  documentId: id,
  documentVersionId: id,
  document: { id, title, deletedAt },
});

beforeEach(() => {
  h.specs.length = 0;
  h.query.mockReset();
  h.count.mockReset().mockResolvedValue(0);
  h.findMany.mockReset().mockResolvedValue([]);
  h.antwort = { page: 1, pageSize: 500, total: 0, truncated: false, documents: [] };
});

describe('Belegsuche der Werkbank', () => {
  it('blättert bei fibu nach Eingangstag und zeigt nur gebundene Belege mit Titel', async () => {
    h.antwort = {
      page: 2,
      pageSize: 500,
      total: 1200,
      truncated: true,
      documents: [beleg(DOK_A, { allocations: 2, logicalReference: 'RE-7' }), beleg(DOK_B)],
    };
    h.findMany.mockResolvedValue([bindung(DOK_A, 'Rechnung Beispiel GmbH')]);
    const ergebnis = await belegeSuchenAction(MANDANT, {
      von: '2026-01-01',
      bis: '2026-01-31',
      seite: '2',
    });
    expect(ergebnis).toEqual({
      ok: true,
      belege: [
        {
          dokumentId: DOK_A,
          titel: 'Rechnung Beispiel GmbH',
          referenz: 'RE-7',
          aufteilungen: 2,
        },
      ],
      seite: 2,
      seiten: 3,
    });
    expect(h.query).toHaveBeenCalledExactlyOnceWith('belegeLesen', {
      suche: undefined,
      von: '2026-01-01',
      bis: '2026-01-31',
      seite: '2',
    });
    // Ohne Suchtext keine Titelsuche.
    expect(h.count).not.toHaveBeenCalled();
    expect(h.specs[0]).toMatchObject({ nurLesen: true, mandantId: MANDANT });
  });

  it('sucht den Titel in der Konsole: angenommene, nicht gelöste Belege des Mandanten', async () => {
    h.count.mockResolvedValue(501);
    h.findMany.mockImplementation(async ({ where }: { where: { fibuSubject?: string } }) =>
      where.fibuSubject ? [{ document: { id: DOK_C, title: 'Tankquittung 50%' } }] : [],
    );
    const ergebnis = await belegeSuchenAction(MANDANT, { suche: ' 50% ', bis: '2026-07-01' });
    expect(ergebnis).toMatchObject({
      ok: true,
      belege: [{ dokumentId: DOK_C, titel: 'Tankquittung 50%', referenz: null, aufteilungen: 0 }],
      seite: 1,
      seiten: 2,
    });
    expect(h.query.mock.calls[0]?.[1]).toMatchObject({ suche: '50%', seite: '1' });
    expect(h.count.mock.calls[0]?.[0]).toEqual({
      where: {
        tenantId: 'tenant-a',
        clientId: MANDANT,
        fibuSubject: 'BELEG',
        fibuBelegZweck: { in: ['FIBU_BELEG', 'TAXONE_EINGANG'] },
        // Ende des Tages in Berlin, nicht in UTC.
        fibuAngenommenAm: { not: null, lte: new Date('2026-07-01T21:59:59.999Z') },
        releasedAt: null,
        document: { deletedAt: null, title: { contains: '50\\%', mode: 'insensitive' } },
      },
    });
  });

  it('nennt einen Beleg, den beide Suchen finden, einmal', async () => {
    h.antwort = { page: 1, pageSize: 500, total: 1, truncated: false, documents: [beleg(DOK_A)] };
    h.count.mockResolvedValue(1);
    h.findMany.mockImplementation(async ({ where }: { where: { fibuSubject?: string } }) =>
      where.fibuSubject
        ? [{ document: { id: DOK_A, title: 'Rechnung' } }]
        : [bindung(DOK_A, 'Rechnung')],
    );
    expect(await belegeSuchenAction(MANDANT, { suche: 'Rechnung' })).toMatchObject({
      belege: [{ dokumentId: DOK_A }],
      seiten: 1,
    });
  });

  it('weist einen Tag ab, den es nicht gibt', async () => {
    expect(await belegeSuchenAction(MANDANT, { von: '2026-02-31' })).toMatchObject({
      ok: false,
      errorCode: 'VALIDATION_ERROR',
    });
    expect(h.query).not.toHaveBeenCalled();
  });
});
