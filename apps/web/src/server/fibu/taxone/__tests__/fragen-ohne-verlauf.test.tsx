// @vitest-environment jsdom
// Fachkatalog: FIBU-DIENST-001, PORTAL-INBOX-SUBMISSION-001
// K-T01: Fragen, deren Verlauf die angemeldete Person nicht lesen kann (kein Recht für
// Mandantenpost, Nachrichtenfach aus, kein Verlauf). fibu liefert Text und Zeitpunkt der
// Antwort leer; die Oberfläche zeigte leere Fragen, „Antwort vom undefined.undefined.“ und
// ein Antwortfeld, dessen Antwort die Konsole abweist. Beide Seiten mit der echten
// Ansicht aus @taxone/ui; ersetzt sind Einstieg, fibu und das Postfach.
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  seite: {} as Record<string, unknown>,
  fragen: [] as unknown[],
  verlaeufe: [] as unknown[],
  fachAn: true,
}));

vi.mock('@/server/logger', () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('next/navigation', () => ({
  notFound: vi.fn(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/fragen',
}));
vi.mock('@/components/portal-page', () => ({ portalPage: (seite: unknown) => seite }));
vi.mock('@/server/fibu/portal-seite', () => ({ fibuPortalSeite: async () => h.seite }));
vi.mock('@/server/fibu/seite', () => ({ fibuMandantSeite: async () => h.seite }));
vi.mock('@/server/fibu/seitenabruf', () => ({
  fibuTenantLesen: (_seite: unknown, fn: (tx: unknown) => unknown) =>
    fn({ $queryRaw: async () => h.verlaeufe.flat() }),
}));
vi.mock('@/server/settings/portal-features', () => ({
  readPortalFeaturesTx: async () => ({ clientInbox: h.fachAn }),
}));
vi.mock('@/server/fibu/taxone/sichten', () => {
  const lesen = async () => ({
    ok: true,
    daten: { items: h.fragen, openCount: 0, unseenCount: 0, advisorLabel: 'Ihre Kanzlei' },
  });
  return { taxoneLesen: lesen, taxoneLesenOptional: lesen };
});
vi.mock('@/app/portal/(protected)/taxone/_aktionen/fragen', () => ({
  askAdvisor: vi.fn(),
  withdrawQuestion: vi.fn(),
  answerQuestion: vi.fn(),
  markAnswersSeen: vi.fn(async () => ({ ok: true })),
}));
vi.mock('@/app/staff/(protected)/clients/[id]/taxone/_aktionen/taxone', () => ({
  askAdvisor: vi.fn(),
  withdrawQuestion: vi.fn(),
  answerQuestion: vi.fn(),
  markAnswersSeen: vi.fn(),
}));

import KanzleiSeite from '@/app/staff/(protected)/clients/[id]/taxone/fragen/page';
import PortalSeite from '@/app/portal/(protected)/taxone/fragen/page';

const TENANT = '11111111-1111-4111-8111-111111111111';
const MANDANT = '33333333-3333-4333-8333-333333333333';
const OFFEN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BEANTWORTET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

// 23:30 Uhr UTC ist in Berlin schon der 22.12.
const offen = { id: OFFEN, askedAt: '2026-12-21T23:30:00.000Z', text: '' };
const beantwortet = {
  id: BEANTWORTET,
  askedAt: '2026-12-21T10:00:00.000Z',
  text: '',
  ref: { kind: 'inbound', id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', label: 'Beispielfirma' },
  answer: { text: '', at: '', by: 'Erika Beispiel' },
};
const verlauf = (threadId: string, frage: string, antwort?: string) => [
  {
    ...{ threadId, authorType: 'CLIENT_CONTACT', body: frage },
    createdAt: new Date('2026-12-22T10:00:00Z'),
  },
  ...(antwort === undefined
    ? []
    : [
        {
          ...{ threadId, authorType: 'STAFF', body: antwort },
          createdAt: new Date('2026-12-23T10:00:00Z'),
        },
      ]),
];

function portal() {
  h.seite = {
    ok: true,
    art: 'PORTAL',
    mandantId: MANDANT,
    session: { user: { tenantId: TENANT } },
  };
  return (PortalSeite as unknown as () => Promise<React.ReactElement>)();
}
function kanzlei(permissions: string[]) {
  h.seite = {
    ok: true,
    art: 'MANDANT',
    mandantId: MANDANT,
    session: { user: { tenantId: TENANT, role: 'EMPLOYEE', permissions } },
    akteur: { knd: 'KANZLEI', rechte: ['buchen'], ltg: false, cli: { id: MANDANT } },
  };
  return KanzleiSeite({ params: Promise.resolve({ id: MANDANT }) });
}
const inhalt = () => document.body.textContent ?? '';

beforeEach(() => {
  h.fragen = [offen, beantwortet];
  h.verlaeufe = [];
  h.fachAn = true;
});
afterEach(cleanup);

describe('Mandantenakte', () => {
  it('ohne Recht für Mandantenpost: Hinweis statt leerer Fragen und Antwortfelder', async () => {
    render(await kanzlei([]));
    expect(inhalt()).not.toContain('undefined');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(inhalt()).toContain('Dafür fehlt Ihnen das Recht für Mandantenpost');
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Gefragt am 22.12.2026, offen',
      'Gefragt am 21.12.2026 zu Beispielfirma, beantwortet',
    ]);
    // Kein „Keine Fragen“ daneben; die Überschrift bleibt.
    expect(inhalt()).not.toContain('Keine Fragen');
    expect(screen.getByRole('heading', { level: 1, name: 'Fragen' })).toBeTruthy();
  });

  it('mit Recht: nur Fragen ohne Verlauf stehen im Hinweis, die übrigen lassen sich beantworten', async () => {
    h.verlaeufe = [verlauf(BEANTWORTET, 'Gehört das dazu?', 'Ja.')];
    render(await kanzlei(['PORTAL_INBOX_MANAGE']));
    expect(inhalt()).toContain('keinen Verlauf im Postfach');
    expect(inhalt()).not.toContain('fehlt Ihnen das Recht');
    expect(screen.getByText('Gehört das dazu?')).toBeTruthy();
    expect(screen.getByText('Antwort vom 23.12.2026, Erika Beispiel')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  // Die Antwort ist in fibu vermerkt, die Nachricht aber nicht gespeichert: Die Kanzlei
  // sendet sie erneut (RUECKFRAGE_TEXTE.antwortNichtGespeichert).
  it('Vermerk ohne Nachricht: die Frage steht als offen da und lässt sich beantworten', async () => {
    h.fragen = [beantwortet];
    h.verlaeufe = [verlauf(BEANTWORTET, 'Gehört das dazu?')];
    render(await kanzlei(['PORTAL_INBOX_MANAGE']));
    expect(inhalt()).not.toContain('undefined');
    expect(screen.getByRole('textbox', { name: 'Antwort' })).toBeTruthy();
  });

  it('alles lesbar: kein Hinweis', async () => {
    h.verlaeufe = [verlauf(OFFEN, 'Noch offen?'), verlauf(BEANTWORTET, 'Gehört das?', 'Ja.')];
    render(await kanzlei(['PORTAL_INBOX_MANAGE']));
    expect(document.querySelector('.alert-warning')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Antwort' })).toBeTruthy();
  });
});

describe('Portal', () => {
  it('Nachrichtenfach aus: offene Frage mit Erklärung und „Zurücknehmen“, beantwortete im Hinweis', async () => {
    h.fachAn = false;
    render(await portal());
    expect(inhalt()).not.toContain('undefined');
    const frage = screen.getByText('Gefragt am 22.12.2026').closest('li')!;
    expect(frage.textContent).toContain('Nachrichtenfach');
    expect(within(frage).getByRole('button', { name: 'Zurücknehmen' })).toBeTruthy();
    const hinweis = document.querySelector<HTMLElement>('.alert-warning')!;
    expect(hinweis.textContent).toContain('Nachrichtenfach');
    expect(within(hinweis).getAllByRole('listitem')).toHaveLength(1);
  });

  it('Frage ohne Verlauf: sagt, dass die Kanzlei sie nicht lesen kann und was zu tun ist', async () => {
    h.fragen = [offen];
    render(await portal());
    const frage = screen.getByText('Gefragt am 22.12.2026').closest('li')!;
    expect(frage.textContent).toMatch(/kein Text gespeichert.*zurück.*neu/s);
    expect(document.querySelector('.alert-warning')).toBeNull();
  });

  it('Vermerk ohne Nachricht: noch keine Antwort, kein leeres Datum', async () => {
    h.fragen = [beantwortet];
    h.verlaeufe = [verlauf(BEANTWORTET, 'Gehört das dazu?')];
    render(await portal());
    expect(inhalt()).not.toContain('undefined');
    expect(screen.getByText('Warten auf eine Antwort')).toBeTruthy();
  });
});
