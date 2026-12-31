// Fachkatalog: FIBU-PORTAL-001
// F6 (ADR 0016): Texte der taxone-Fragen aus dem Portal-Postfach der Konsole.
// Nur Threads des Mandanten der Seite; Frage = erste Nachricht der
// Kontaktperson; Antwort = letzte Nachricht der Kanzlei, aber nur, wenn fibu
// die Frage als beantwortet führt; Texte aus fibu bleiben. Welche Nachrichten die
// Datenbank dafür liefert, prüft rueckfragen-db.test.ts.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ nachrichten: vi.fn(), tenantLesen: vi.fn() }));

vi.mock('@/server/auth/rbac', () => ({ hasStaffPermission: () => true }));
vi.mock('@/server/settings/portal-features', () => ({
  readPortalFeaturesTx: async () => ({ clientInbox: true }),
}));
vi.mock('@/server/fibu/seitenabruf', () => ({
  fibuTenantLesen: (seite: unknown, fn: (tx: unknown) => unknown) => {
    m.tenantLesen(seite);
    return fn({ $queryRaw: m.nachrichten });
  },
}));

import { fragenMitTexten } from '../fragen';

const TENANT = '11111111-1111-4111-8111-111111111111';
const MANDANT = '33333333-3333-4333-8333-333333333333';
const F1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const F2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const F3 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SEITE = { art: 'PORTAL', mandantId: MANDANT, session: { user: { tenantId: TENANT } } };

function liste(items: unknown[]) {
  return { items, openCount: 0, unseenCount: 0, advisorLabel: 'Ihre Betreuung' } as never;
}

beforeEach(() => vi.clearAllMocks());

describe('fragenMitTexten', () => {
  it('ergänzt leere Texte aus den Threads des Mandanten der Seite', async () => {
    const zeile = (threadId: string, authorType: string, body: string, zeit: number) => ({
      ...{ threadId, authorType, body },
      createdAt: new Date(zeit),
    });
    m.nachrichten.mockResolvedValue([
      zeile(F1, 'CLIENT_CONTACT', 'Wie buche ich das?', 1),
      zeile(F1, 'STAFF', 'Berichtigte Antwort', 3),
      zeile(F2, 'CLIENT_CONTACT', 'Noch offen?', 4),
      zeile(F2, 'STAFF', 'Nicht von fibu vermerkt', 5),
    ]);
    const ergebnis = await fragenMitTexten(
      SEITE as never,
      liste([
        { id: F1, askedAt: 'a', text: '', answer: { text: '', at: '', by: 'Anna Muster' } },
        { id: F2, askedAt: 'b', text: '' },
        { id: F3, askedAt: 'c', text: 'Text aus fibu' },
      ]),
    );
    expect(m.nachrichten.mock.calls[0]!.slice(1)).toEqual([TENANT, MANDANT, [F1, F2]]);
    expect(ergebnis.ohneVerlauf).toBeNull();
    expect(ergebnis.liste.items).toEqual([
      {
        id: F1,
        askedAt: 'a',
        text: 'Wie buche ich das?',
        answer: { text: 'Berichtigte Antwort', at: new Date(3).toISOString(), by: 'Anna Muster' },
      },
      // Offen laut fibu: keine Antwort aus dem Postfach erfinden.
      { id: F2, askedAt: 'b', text: 'Noch offen?' },
      { id: F3, askedAt: 'c', text: 'Text aus fibu' },
    ]);
  });

  it('liest nichts, wenn fibu alle Texte liefert', async () => {
    const voll = liste([{ id: F3, askedAt: 'c', text: 'Text' }]);
    expect(await fragenMitTexten(SEITE as never, voll)).toEqual({
      liste: voll,
      ohneVerlauf: null,
    });
    expect(m.tenantLesen).not.toHaveBeenCalled();
  });
});
