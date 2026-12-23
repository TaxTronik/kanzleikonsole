// Fachkatalog: FIBU-NACHWEIS-001
//
// Ursprungsbeleg eines Anlageguts (C2): fibu nennt nur die Dokument-ID. Titel und Link
// zeigt die Konsole nur für ein Dokument, das sie für diesen Mandanten gebunden hat und
// das nicht gelöscht ist; im Formular auch dann, wenn es älter ist als die geladenen.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ findMany: vi.fn(), findFirst: vi.fn(), lesen: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('@/server/fibu/seite', () => ({
  fibuLesen: h.lesen,
  fibuTenantLesen: async (_seite: unknown, lesen: (tx: unknown) => Promise<unknown>) =>
    lesen({ fibuDocumentReference: { findMany: h.findMany, findFirst: h.findFirst } }),
}));
vi.mock('../anlagen/anlage-form', () => ({}));

import { belegvorratLesen, ursprungsbelegLesen } from '../anlagen/belegvorrat';

const MANDANT = '11111111-1111-4111-8111-111111111111';
const NEU = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ALT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const seite = { mandantId: MANDANT, session: { user: { tenantId: 'tenant-a' } } } as never;

beforeEach(() => {
  vi.resetAllMocks();
  h.lesen.mockResolvedValue({
    ok: true,
    daten: {
      total: 700,
      documents: [
        {
          beleg: { dokumentId: NEU, versionId: NEU, sha256: 'a'.repeat(64) },
          documentType: 'PDF_OR_ZUGFERD',
          logicalReference: 'RE-1',
          receivedAt: '2026-12-01T10:00:00.000Z',
          allocations: 0,
          postedAllocations: 0,
          matches: [],
        },
      ],
    },
  });
  h.findMany.mockResolvedValue([
    {
      documentId: NEU,
      documentVersionId: NEU,
      document: { id: NEU, title: 'Rechnung neu', deletedAt: null },
    },
  ]);
  h.findFirst.mockResolvedValue({ document: { id: ALT, title: 'Rechnung alt' } });
});

describe('Ursprungsbeleg', () => {
  it('sucht nur unter den Bindungen dieses Mandanten und ohne Gelöschte', async () => {
    expect(await ursprungsbelegLesen(seite, ALT)).toEqual({ id: ALT, titel: 'Rechnung alt' });
    expect(h.findFirst.mock.calls[0]![0].where).toEqual({
      tenantId: 'tenant-a',
      clientId: MANDANT,
      documentId: ALT,
      document: { deletedAt: null },
    });
    h.findFirst.mockResolvedValue(null);
    expect(await ursprungsbelegLesen(seite, ALT)).toBeNull();
  });

  it('fragt ohne Ursprungsbeleg nichts ab', async () => {
    expect(await ursprungsbelegLesen(seite, null)).toBeNull();
    expect(h.findFirst).not.toHaveBeenCalled();
  });
});

describe('Belege zur Auswahl', () => {
  it('ergänzt den Titel eines gespeicherten Belegs, der nicht geladen ist', async () => {
    const vorrat = await belegvorratLesen(seite, ALT);
    expect(vorrat).toMatchObject({
      total: 700,
      titel: { [NEU]: 'Rechnung neu', [ALT]: 'Rechnung alt' },
    });
    expect(vorrat?.documents).toEqual([
      expect.objectContaining({ logicalReference: 'RE-1', allocations: 0 }),
    ]);
  });

  it('meldet eine Liste, die fibu nicht liefert, statt sie leer zu zeigen', async () => {
    h.lesen.mockResolvedValue({ ok: false, zustand: { art: 'nicht-erreichbar' } });
    expect(await belegvorratLesen(seite, null)).toBeNull();
  });
});
