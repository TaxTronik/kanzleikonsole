// Fachkatalog: FIBU-PORTAL-001
// F6 (ADR 0016): Texte der taxone-Fragen aus dem Portal-Postfach der Konsole.
// Nur Threads des Mandanten der Seite; Frage = erste Nachricht der
// Kontaktperson; Antwort = letzte Nachricht der Kanzlei, aber nur, wenn fibu
// die Frage als beantwortet führt; Texte aus fibu bleiben.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ findMany: vi.fn(), tenantLesen: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/rbac', () => ({ hasStaffPermission: () => true }));
vi.mock('@/server/settings/portal-features', () => ({
  readPortalFeaturesTx: async () => ({ clientInbox: true }),
}));
vi.mock('@/server/fibu/seite', () => ({
  fibuTenantLesen: (seite: unknown, fn: (tx: unknown) => unknown) => {
    m.tenantLesen(seite);
    return fn({ portalInboxThread: { findMany: m.findMany } });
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
    m.findMany.mockResolvedValue([
      {
        id: F1,
        messages: [
          { authorType: 'CLIENT_CONTACT', body: 'Wie buche ich das?', createdAt: new Date(1) },
          { authorType: 'STAFF', body: 'Erste Antwort', createdAt: new Date(2) },
          { authorType: 'STAFF', body: 'Berichtigte Antwort', createdAt: new Date(3) },
        ],
      },
      {
        id: F2,
        messages: [
          { authorType: 'CLIENT_CONTACT', body: 'Noch offen?', createdAt: new Date(4) },
          { authorType: 'STAFF', body: 'Nicht von fibu vermerkt', createdAt: new Date(5) },
        ],
      },
    ]);
    const ergebnis = await fragenMitTexten(
      SEITE as never,
      liste([
        { id: F1, askedAt: 'a', text: '', answer: { text: '', at: '', by: 'Anna Muster' } },
        { id: F2, askedAt: 'b', text: '' },
        { id: F3, askedAt: 'c', text: 'Text aus fibu' },
      ]),
    );
    expect(m.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: TENANT, clientId: MANDANT, id: { in: [F1, F2] } },
      }),
    );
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
