// Fachkatalog: FIBU-PORTAL-001
// Fachkatalog: FIBU-AKTEUR-001
// F6 (ADR 0016): taxone-Bereich der Mandantenakte am Einstieg. Jede Seite und
// das Layout beginnen mit fibuMandantSeite(id); ohne Dienst der feste Hinweis,
// ohne fibu-Recht „kein Recht“, ohne eingerichtete Buchhaltung (taxone-
// Endpunkte 404 → null) der Hinweis auf die Einrichtung statt 404. Jede Seite
// liest ihre `taxone*`-Sichten bzw. Freischaltung und Bankkonten; Bedienelemente
// nach Rechten; Aktionen an den geprüften Mandanten gebunden.
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  seite: {} as Record<string, unknown>,
  optional: vi.fn(),
  taxone: vi.fn(),
  fragen: vi.fn(),
  props: {} as Record<string, Record<string, unknown>>,
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/server/actions/audit', () => ({ audit: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('next/navigation', () => ({
  useSelectedLayoutSegment: () => null,
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: unknown }) => (
    <a href={href}>{children as string}</a>
  ),
}));
vi.mock('@/components/fibu/zustand', () => ({
  FibuZustandHinweis: ({ zustand }: { zustand: { art: string } }) => (
    <p data-fibu-zustand={zustand.art}>Hinweis</p>
  ),
}));
vi.mock('@/server/fibu/seite', () => ({
  fibuMandantSeite: async () => h.seite,
  fibuLesenOptional: (...args: unknown[]) => h.optional(...args),
}));
vi.mock('@/server/fibu/taxone/sichten', () => ({
  taxoneLesenOptional: (...args: unknown[]) => h.taxone(...args),
}));
vi.mock('@/server/fibu/taxone/fragen', () => ({
  fragenMitTexten: async (_seite: unknown, liste: unknown) => {
    h.fragen(liste);
    return { liste, ohneVerlauf: null };
  },
}));
vi.mock('@taxone/ui', () => {
  const ansicht =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) => {
      h.props[name] = props;
      return <div data-ansicht={name}>{children as string}</div>;
    };
  return Object.fromEntries(
    ['TaxoneProvider', 'CatalogView', 'CatalogForm', 'AdvisorPanel', 'QuestionsView'].map((n) => [
      n,
      ansicht(n),
    ]),
  );
});
vi.mock('@taxone/ui/styles/taxone.css', () => ({}));
vi.mock('../_components/portal-settings', () => ({
  PortalSettings: (props: Record<string, unknown>) => {
    h.props['PortalSettings'] = props;
    return <div data-ansicht="PortalSettings" />;
  },
}));

import { ENDPUNKTE } from '@taxtronik/fibu-contract';

const MANDANT = '33333333-3333-4333-8333-333333333333';
const ITEM = '66666666-6666-4666-8666-666666666666';

function seite(rechte: string[]) {
  return {
    ok: true,
    art: 'MANDANT',
    mandantId: MANDANT,
    mandant: { id: MANDANT, name: 'Beispiel GmbH', datevNo: null },
    session: { user: { tenantId: 't', staffId: 's', fullName: 'Erika Beispiel' } },
    akteur: { knd: 'KANZLEI', rechte, ltg: false, cli: { id: MANDANT } },
  };
}

type Modul = { default: (props: never) => Promise<unknown> };

const SEITEN: Array<[string, () => Promise<Modul>, Record<string, string>, string[]]> = [
  [
    'Freischaltung',
    () => import('../page'),
    {},
    ['taxonePortalLesen', 'bankkontenLesen', 'uebersichtLesen'],
  ],
  [
    'leistungen',
    () => import('../leistungen/page'),
    {},
    ['taxoneLeistungenLesen', 'taxoneBetriebeLesen', 'taxoneEinstellungenLesen'],
  ],
  ['leistungen/neu', () => import('../leistungen/neu/page'), {}, ['taxoneBetriebeLesen']],
  [
    'leistungen/[itemId]',
    () => import('../leistungen/[itemId]/page'),
    { itemId: ITEM },
    ['taxoneLeistungenLesen', 'taxoneBetriebeLesen'],
  ],
  [
    'betreuung',
    () => import('../betreuung/page'),
    {},
    ['taxoneEinstellungenLesen', 'taxoneBetriebeLesen'],
  ],
  ['fragen', () => import('../fragen/page'), {}, ['taxoneFragenLesen']],
];

async function zeige(modul: () => Promise<Modul>, params: Record<string, string> = {}) {
  const { default: Seite } = await modul();
  const element = await Seite({ params: Promise.resolve({ id: MANDANT, ...params }) } as never);
  return element === null ? '' : renderToStaticMarkup(element as ReactElement);
}

function gelesen() {
  return [
    ...h.optional.mock.calls.map((c) => (c[1] as { name: string }).name),
    ...h.taxone.mock.calls.map((c) => c[1] as string),
  ];
}

function liefere(daten: Record<string, unknown>) {
  const antwort = async (name: string) => ({
    ok: true,
    daten: daten[name] ?? null,
    requestId: null,
  });
  h.optional.mockImplementation((_s: unknown, e: { name: string }) => antwort(e.name));
  h.taxone.mockImplementation((_s: unknown, name: string) => antwort(name));
}

beforeEach(() => {
  vi.clearAllMocks();
  h.props = {};
  h.seite = seite(['buchen', 'verwalten']);
  liefere({});
});

describe('Einstieg aller Seiten', () => {
  it.each(SEITEN)(
    '%s: ohne Dienst Hinweis, ohne Recht „kein Recht“, ohne Lesen',
    async (_n, modul, params) => {
      h.seite = { ok: false, zustand: { art: 'NICHT_KONFIGURIERT' } };
      expect(await zeige(modul, params)).toContain('data-fibu-zustand="NICHT_KONFIGURIERT"');
      h.seite = seite([]);
      expect(await zeige(modul, params)).toContain(
        'Für die Finanzbuchführung fehlt Ihnen ein Recht',
      );
      expect(gelesen()).toEqual([]);
    },
  );

  it.each(SEITEN)(
    '%s: ohne Buchhaltung Hinweis auf die Einrichtung statt 404',
    async (_n, modul, params, sichten) => {
      const html = await zeige(modul, params);
      expect(gelesen()).toEqual(sichten);
      expect(html).toContain('Für diesen Mandanten ist noch keine Buchhaltung eingerichtet.');
      expect(html).toContain(`href="/staff/clients/${MANDANT}/fibu"`);
    },
  );

  it.each(SEITEN)('%s: Störung als fester Hinweis', async (_n, modul, params) => {
    const stoerung = { ok: false, zustand: { art: 'NICHT_ERREICHBAR', requestId: null } };
    h.optional.mockResolvedValue(stoerung);
    h.taxone.mockResolvedValue(stoerung);
    expect(await zeige(modul, params)).toContain('data-fibu-zustand="NICHT_ERREICHBAR"');
  });
});

describe('Inhalte nach Rechten', () => {
  it('Freischaltung und Bankkonten: Stand und Konten aus fibu, Verwalten steuert die Bedienung', async () => {
    liefere({
      taxonePortalLesen: { enabled: true, changedAt: '2026-12-31T23:30:00.000Z' },
      bankkontenLesen: {
        accounts: [
          { id: 'a', label: 'Geschäftskonto', archived: false },
          { id: 'b', label: 'Alt', archived: true },
        ],
      },
      uebersichtLesen: { units: [{ id: 'u', name: 'Laden', active: true, kind: null }] },
    });
    await zeige(() => import('../page'));
    expect(h.optional.mock.calls.map((c) => c[1])).toEqual([
      ENDPUNKTE.taxonePortalLesen,
      ENDPUNKTE.bankkontenLesen,
      // FP-A2-13: Betriebe zur Zuordnung eines Bankkontos.
      ENDPUNKTE.uebersichtLesen,
    ]);
    // 23:30 UTC am 31.12. ist in Berlin schon der 1.1.
    expect(h.props['PortalSettings']).toMatchObject({
      portalEnabled: true,
      changedAt: expect.stringContaining('01.01.2027'),
      accounts: [{ id: 'a', label: 'Geschäftskonto', archived: false }],
      betriebe: [{ id: 'u', name: 'Laden', active: true }],
      darfVerwalten: true,
    });
    h.seite = seite(['buchen']);
    await zeige(() => import('../page'));
    expect(h.props['PortalSettings']).toMatchObject({ darfVerwalten: false });
  });

  it('Leistungen: pflegen nur mit „Buchen“; unbekannte Leistung 404', async () => {
    liefere({ taxoneLeistungenLesen: [], taxoneBetriebeLesen: [], taxoneEinstellungenLesen: {} });
    h.seite = seite(['verwalten']);
    await zeige(() => import('../leistungen/page'));
    expect(h.props['CatalogView']).toMatchObject({ canManage: false });
    h.seite = seite(['buchen']);
    await zeige(() => import('../leistungen/page'));
    expect(h.props['CatalogView']).toMatchObject({ canManage: true });
    await expect(
      zeige(() => import('../leistungen/[itemId]/page'), { itemId: ITEM }),
    ).rejects.toThrow('NOT_FOUND');
    await expect(
      zeige(() => import('../leistungen/[itemId]/page'), { itemId: 'x' }),
    ).rejects.toThrow('NOT_FOUND');
  });

  it('Leistung: Name der angemeldeten Person nur zur Anzeige, Aktionen gebunden', async () => {
    liefere({
      taxoneLeistungenLesen: [{ id: ITEM, review: { status: 'pending' } }],
      taxoneBetriebeLesen: [],
    });
    await zeige(() => import('../leistungen/[itemId]/page'), { itemId: ITEM.toUpperCase() });
    expect(h.props['CatalogForm']).toMatchObject({
      item: { id: ITEM },
      approverName: 'Erika Beispiel',
    });
    const aktionen = h.props['CatalogForm']!['actions'] as Record<string, unknown>;
    expect(Object.keys(aktionen).sort()).toEqual(['approveCatalogItem', 'saveCatalogItem']);
  });

  it('FP-G1-N01: Betreuung erklärt, bis wann der Beginnmonat änderbar ist und was mitzieht', async () => {
    liefere({ taxoneEinstellungenLesen: { advisorLabel: 'Betreuung' }, taxoneBetriebeLesen: [] });
    await zeige(() => import('../betreuung/page'));
    const hinweis = renderToStaticMarkup(<>{h.props['AdvisorPanel']!['intro'] as ReactNode}</>);
    expect(hinweis).toContain('solange zum Betrieb noch nichts erfasst ist');
    expect(hinweis).toContain('Angelegte Wirtschaftsjahre ziehen dann mit');
    expect(hinweis).toContain('ein Rumpfwirtschaftsjahr behält sein Ende');
  });

  it('Fragen: Texte aus dem Postfach, Ansicht der Betreuung', async () => {
    liefere({ taxoneFragenLesen: { items: [] } });
    await zeige(() => import('../fragen/page'));
    expect(h.fragen).toHaveBeenCalledWith({ items: [] });
    expect(h.props['QuestionsView']).toMatchObject({ advisor: true });
  });
});

describe('Layout', () => {
  it('Provider mit dem Pfad der Mandantenakte, sonst die Hinweise', async () => {
    const { default: Layout } = await import('../layout');
    const zeigeLayout = async () =>
      renderToStaticMarkup(
        await Layout({ children: 'Inhalt', params: Promise.resolve({ id: MANDANT }) }),
      );
    liefere({ taxoneEinstellungenLesen: { advisorLabel: 'Ihre Betreuung' } });
    const html = await zeigeLayout();
    expect(html).toContain('Inhalt');
    expect(html).toContain('Beispiel GmbH');
    expect(h.props['TaxoneProvider']).toMatchObject({
      basePath: `/staff/clients/${MANDANT}/taxone`,
      advisorLabel: 'Ihre Betreuung',
      assistant: false,
    });
  });

  it.each([
    ['ohne Buchhaltung', () => undefined, 'noch keine Buchhaltung eingerichtet'],
    ['ohne fibu-Recht', () => (h.seite = seite([])), 'fehlt Ihnen'],
    [
      'ohne Dienst',
      () => (h.seite = { ok: false, zustand: { art: 'NICHT_KONFIGURIERT' } }),
      'data-fibu-zustand="NICHT_KONFIGURIERT"',
    ],
  ])(
    '%s: ein Hinweis; ungültige Kennung ergibt 404 (FIBU-DIENST-001)',
    async (_n, stelle, text) => {
      stelle();
      const { default: Layout } = await import('../layout');
      const { default: Page } = await import('../leistungen/[itemId]/page');
      // Wie bei Next: Die Seite rendert neben dem Layout; ihr Abbruch zählt erst dort,
      // wo das Layout sie ausgibt.
      const imLayout = async (itemId: string) => {
        const inhalt = await Page({ params: Promise.resolve({ id: MANDANT, itemId }) }).catch(
          (abbruch: unknown) => {
            const Abbruch = () => {
              throw abbruch;
            };
            return <Abbruch />;
          },
        );
        return renderToStaticMarkup(
          await Layout({ children: inhalt, params: Promise.resolve({ id: MANDANT }) }),
        );
      };
      expect((await imLayout(ITEM)).split(text)).toHaveLength(2);
      const fehler = await imLayout('kaputt').then(
        () => null,
        (e: unknown) => e as Error,
      );
      expect(fehler?.message).toBe('NOT_FOUND');
    },
  );
});
