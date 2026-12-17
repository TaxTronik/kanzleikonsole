// Fachkatalog: FIBU-NACHWEIS-001
//
// Titel der Belege für die Buchungswerkbank (buchungen/[batchId]/belegtitel.ts):
// Die Konsole zeigt einen Titel nur für Referenzen, die sie selbst an fibu
// gebunden hat (gleicher Tenant, Mandant, Dokument und Version, Dokument nicht
// gelöscht) – dieselbe Prüfung wie die Belegseite (belege/dokumente.ts). Das
// Ergebnis ist nach Dokument-ID geschlüsselt, weil die Werkbank Belege und
// Vorschläge über die Dokument-ID wählt.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  findMany: vi.fn(),
  kontexte: 0,
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/fibu/seite', () => ({
  fibuTenantLesen: async (_seite: unknown, lesen: (tx: unknown) => Promise<unknown>) => {
    h.kontexte += 1;
    return lesen({ fibuDocumentReference: { findMany: h.findMany } });
  },
}));

import { belegtitelLesen } from '../buchungen/[batchId]/belegtitel';

const MANDANT = '11111111-1111-4111-8111-111111111111';
const DOK_A = 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA';
const VER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const DOK_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const VER_B1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const VER_B2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
const DOK_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const VER_C = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';

const seite = {
  mandantId: MANDANT,
  session: { user: { tenantId: 'tenant-a', staffId: 'staff-a' } },
} as never;

beforeEach(() => {
  h.findMany.mockReset();
  h.kontexte = 0;
});

describe('Belegtitel der Werkbank', () => {
  it('liest nur gebundene Versionen des Mandanten und schlüsselt nach Dokument-ID', async () => {
    h.findMany.mockResolvedValue([
      {
        documentId: DOK_A.toLowerCase(),
        documentVersionId: VER_A,
        document: { id: DOK_A.toLowerCase(), title: 'Rechnung Beispiel GmbH', deletedAt: null },
      },
      // Andere Version als die Referenz: keine Bindung dieser Referenz.
      {
        documentId: DOK_B,
        documentVersionId: VER_B2,
        document: { id: DOK_B, title: 'Quittung Max Mustermann', deletedAt: null },
      },
      // Gelöscht: kein Titel.
      {
        documentId: DOK_C,
        documentVersionId: VER_C,
        document: { id: DOK_C, title: 'Beleg Erika Beispiel', deletedAt: new Date() },
      },
    ]);
    const titel = await belegtitelLesen(seite, [
      { dokumentId: DOK_A, versionId: VER_A },
      { dokumentId: DOK_B, versionId: VER_B1 },
      { dokumentId: DOK_C, versionId: VER_C },
    ]);
    expect(titel).toEqual({ [DOK_A.toLowerCase()]: 'Rechnung Beispiel GmbH' });
    expect(h.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenantId: 'tenant-a', clientId: MANDANT }),
      }),
    );
  });

  it('öffnet ohne Referenzen keine Transaktion', async () => {
    expect(await belegtitelLesen(seite, [])).toEqual({});
    expect(h.kontexte).toBe(0);
  });
});
