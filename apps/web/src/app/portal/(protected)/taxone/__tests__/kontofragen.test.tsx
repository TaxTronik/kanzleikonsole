// @vitest-environment jsdom
// Fachkatalog: FIBU-PORTAL-001
// Seit Vertrag fd8688c und taxone 0084326 (f8 6, 8, 15, 16; TX1-BNK-001, TX1-LST-001): Was
// fibu auf der Belegseite liefert, kommt durch die Hülle des Portals bei der
// Mandantin an, und ihre Antwort nennt den angezeigten Mandanten. Echte Oberfläche
// aus @taxone/ui; ersetzt sind nur die Aktionen.
import type { ComponentProps } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BankQuestion, InboundSummary } from '@taxone/core';
import { InboundDetail, InboundView } from '@taxone/ui';
import { ShownClientPage, ShownClientProvider } from '@/components/shown-client';
import { TaxoneAnsicht, TaxonePortalProvider } from '../_components/ansicht';

vi.mock('next/navigation', () => ({
  notFound: vi.fn(),
  unstable_rethrow: vi.fn(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/portal/taxone/eingang',
}));

const MANDANT = 'mandant-a';
const KONTAKT = 'kontakt-a';
type Eingang = ComponentProps<typeof InboundView>;

/** Jede Aktion der Ansicht gibt es; geprüft werden die Kontofragen, die Suche und die Angaben. */
const aktionen = {
  answerBank: vi.fn(),
  undoBank: vi.fn(),
  findInbound: vi.fn(),
  fillInboundBasics: vi.fn(),
};

const FRAGE: BankQuestion = {
  id: 'buchung-1',
  bookingDate: '2027-01-14',
  amountCents: 10_000,
  counterparty: 'Beispielkunde GmbH',
  purpose: 'RE-2027-0001',
  kind: 'missing',
  candidates: [],
};

function beleg(nr: number, mehr: Partial<InboundSummary> = {}): InboundSummary {
  return {
    id: `beleg-${nr}`,
    status: 'new',
    format: 'pdf',
    source: 'upload',
    docType: 'invoice',
    supplierName: `Lieferant ${nr}`,
    invoiceNumber: '',
    invoiceDate: null,
    dueDate: null,
    grossCents: 11_900,
    currency: 'EUR',
    businessUnitId: null,
    receivedAt: '2027-01-14T09:00:00.000Z',
    overdue: false,
    directDebit: false,
    selfBilled: false,
    warnings: 0,
    fileName: `beleg-${nr}.pdf`,
    handedOver: false,
    machineRead: false,
    waiting: false,
    reading: false,
    ...mehr,
  };
}

type Stapelbeleg = Eingang['assignment']['items'][number];

/** E-Rechnung oben auf dem Stapel, der nur noch das Konto fehlt. */
const eRechnung = (warnings: Stapelbeleg['warnings']): Stapelbeleg => ({
  id: 'beleg-1',
  status: 'new',
  format: 'einvoice',
  docType: 'invoice',
  supplierName: 'Beispiel Futter GmbH',
  invoiceNumber: 'R-1',
  invoiceDate: '2027-01-10',
  receivedAt: '2027-01-14T09:00:00.000Z',
  grossCents: 11_900,
  businessUnitId: null,
  accountId: null,
  suggestedAccountId: null,
  fileName: 'rechnung.xml',
  preview: null,
  mailOnly: false,
  needsData: false,
  needsUnit: false,
  machineRead: false,
  reading: false,
  dueDate: null,
  overdue: false,
  directDebit: false,
  debitDue: false,
  selfBilled: false,
  warnings,
});

function belegseite({
  stapel = [],
  fragen = [],
  seite = { page: 1, pages: 1, total: fragen.length },
  belege = [],
  offen = belege.length,
}: {
  stapel?: Stapelbeleg[];
  fragen?: BankQuestion[];
  seite?: { page: number; pages: number; total: number };
  belege?: InboundSummary[];
  offen?: number;
}) {
  const overview: Eingang['overview'] = {
    today: '2027-01-15',
    businessUnitId: null,
    businessUnits: [],
    items: belege,
    counts: { new: offen, checked: 0, paid: 0, rejected: 0 },
    toPayCents: 0,
    overdueCount: 0,
    handedOverCount: 0,
  };
  const assignment: Eingang['assignment'] = {
    items: stapel,
    toPay: [],
    total: stapel.length,
    limit: 50,
    accounts: [],
    businessUnits: [],
    advisorLabel: 'Ihre Kanzlei',
    lockAccounts: false,
    today: '2027-01-15',
    handedOverCount: 0,
    suppliers: [],
  };
  const bank: Eingang['bank'] = {
    questions: fragen,
    questionPage: { size: 100, ...seite },
    pending: [],
    pendingCount: 0,
    done: [],
    doneCount: 0,
    total: seite.total,
    lastImportAt: null,
    latestBookingDate: null,
    advisorLabel: 'Ihre Kanzlei',
  } as Eingang['bank'];
  return render(
    <ShownClientProvider clientId={MANDANT} contactId={KONTAKT}>
      <ShownClientPage clientId={MANDANT} contactId={KONTAKT}>
        <TaxonePortalProvider
          basePath="/portal/taxone"
          advisorLabel="Ihre Kanzlei"
          hints={{ dismissed: [], dismiss: vi.fn() }}
        >
          <TaxoneAnsicht
            ansicht={InboundView}
            overview={overview}
            assignment={assignment}
            bank={bank}
            bankConnections={[]}
            initialId={null}
            mailbox={null}
            actions={aktionen as never}
          />
        </TaxonePortalProvider>
      </ShownClientPage>
    </ShownClientProvider>,
  );
}

const frage = () => within(screen.getByRole('region', { name: 'Frage zum Kontoauszug' }));

beforeEach(() => {
  vi.clearAllMocks();
  aktionen.answerBank.mockResolvedValue({ ok: true });
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// NP-28 (TX1-EIN-010): Die Antwort gilt sofort, die Frage samt Feldern verschwindet dabei.
describe('Belegstapel', () => {
  const offen = { supplierName: '', grossCents: null, invoiceDate: null, needsData: true };
  const neuerBeleg = (id: string): Stapelbeleg => ({
    ...eRechnung([]),
    id,
    format: 'image',
    ...offen,
  });
  const feld = (name: RegExp) => screen.getByLabelText<HTMLInputElement>(name);
  const klick = async (name: RegExp) => {
    const knopf = await screen.findByRole<HTMLButtonElement>('button', { name });
    await waitFor(() => expect(knopf.disabled).toBe(false));
    fireEvent.click(knopf);
  };
  const eintragen = async () => {
    fireEvent.change(feld(/Von wem ist der Beleg/), { target: { value: 'Hofladen Beispiel' } });
    await klick(/^Weiter$/);
    fireEvent.change(feld(/Wie viel steht drauf/), { target: { value: '42,80' } });
    await klick(/^Weiter$/);
    await klick(/^Gestern/);
  };
  const gerollt = () => vi.mocked(Element.prototype.scrollIntoView).mock.contexts as Element[];
  beforeEach(() => {
    vi.stubGlobal('fetch', async () => ({ redirected: false, url: window.location.href }));
  });

  it('ohne Verbindung stehen die eingetragenen Angaben wieder in der Frage', async () => {
    belegseite({ stapel: [neuerBeleg('beleg-1')] });
    aktionen.fillInboundBasics.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await eintragen();
    const meldung = await screen.findByText(/Ihre Eingaben stehen noch da/);
    // Sie steht über dem Beleg und rollt ins Bild: „Fertig“ liegt oft weit darunter.
    await waitFor(() => expect(gerollt()[0]?.contains(meldung)).toBe(true));
    expect(feld(/Oder ein anderer Tag/).value).toBe('2027-01-14');

    // Der zweite Versuch schickt alles, ohne dass sie etwas neu eintippt.
    aktionen.fillInboundBasics.mockResolvedValueOnce({ ok: true });
    await klick(/^Fertig$/);
    await waitFor(() =>
      expect(aktionen.fillInboundBasics).toHaveBeenLastCalledWith(MANDANT, 'beleg-1', {
        supplierName: 'Hofladen Beispiel',
        grossCents: 4280,
        invoiceDate: '2027-01-14',
      }),
    );
    expect(screen.queryByText(/Ihre Eingaben stehen noch da/)).toBeNull();
  });

  it('rollt nicht weg, wenn sie schon beim nächsten Beleg tippt', async () => {
    const fertig = { accountId: 'konto-1', status: 'paid' as const };
    belegseite({ stapel: [{ ...neuerBeleg('beleg-1'), ...fertig }, neuerBeleg('beleg-2')] });
    let scheitern: (grund: Error) => void = () => {};
    aktionen.fillInboundBasics.mockReturnValueOnce(
      new Promise((_erledigt, ablehnen) => {
        scheitern = ablehnen;
      }),
    );
    await eintragen();
    const naechster = await screen.findByLabelText<HTMLInputElement>(/Von wem ist der Beleg/);
    naechster.focus();
    fireEvent.change(naechster, { target: { value: 'Bäckerei' } });
    scheitern(new TypeError('Failed to fetch'));
    expect(await screen.findByText(/^Zu „rechnung.xml": Die Verbindung/)).toBeTruthy();
    expect(gerollt()).toHaveLength(0);
    expect(document.activeElement).toBe(naechster);
    expect(naechster.value).toBe('Bäckerei');
  });
});

describe('Seite eines Belegs', () => {
  it('verspricht nach langem Warten nicht länger, dass das Gelesene gleich dasteht (NP-29)', async () => {
    vi.useFakeTimers();
    // Anmeldung abgelaufen: Die Nachfrage landet auf der Anmeldeseite, neu geladen wird nicht.
    const nachfrage = vi.fn(async () => ({ redirected: true, status: 200 }));
    vi.stubGlobal('fetch', nachfrage);
    const zeit = '2027-01-14T09:00:00.000Z';
    render(
      <ShownClientProvider clientId={MANDANT} contactId={KONTAKT}>
        <ShownClientPage clientId={MANDANT} contactId={KONTAKT}>
          <TaxonePortalProvider
            basePath="/portal/taxone"
            advisorLabel="Ihre Kanzlei"
            hints={{ dismissed: [], dismiss: vi.fn() }}
          >
            <TaxoneAnsicht
              ansicht={InboundDetail}
              view={{
                invoice: {
                  id: 'beleg-1',
                  status: 'new',
                  source: 'upload',
                  format: 'image',
                  receivedAt: zeit,
                  businessUnitId: null,
                  supplierName: '',
                  invoiceNumber: '',
                  invoiceDate: null,
                  dueDate: null,
                  docType: 'invoice',
                  currency: 'EUR',
                  netCents: null,
                  vatCents: null,
                  grossCents: null,
                  extracted: false,
                  awaitsReading: { attempts: 0 },
                  files: [],
                  createdAt: zeit,
                  updatedAt: zeit,
                },
                businessUnits: [],
                findings: [],
                overdue: false,
                missing: [],
                accounts: [],
                suggestedAccountId: null,
                lockAccounts: false,
                bankBookingDate: null,
                today: '2027-01-15',
              }}
              actions={aktionen as never}
            />
          </TaxonePortalProvider>
        </ShownClientPage>
      </ShownClientProvider>,
    );
    expect(screen.getByText(/liest den Beleg gerade/)).toBeTruthy();
    for (let i = 0; i < 20; i += 1) await act(() => vi.advanceTimersByTimeAsync(2500));
    expect(nachfrage).toHaveBeenCalledTimes(14);
    expect(screen.queryByText(/liest den Beleg gerade/)).toBeNull();
    expect(screen.getByText(/Das Lesen dauert länger als sonst/)).toBeTruthy();
  });
});

describe('Kontofragen', () => {
  it('der Hinweis des Kerns (`note`) ersetzt den allgemeinen Text', () => {
    const { unmount } = belegseite({ fragen: [FRAGE] });
    expect(frage().getByText(/findet keine offene Rechnung über diesen Betrag/)).toBeTruthy();
    unmount();
    belegseite({ fragen: [{ ...FRAGE, note: 'Offen sind dort 238,00 €.' }] });
    expect(frage().getByText('Offen sind dort 238,00 €.')).toBeTruthy();
    expect(frage().queryByText(/findet keine offene Rechnung/)).toBeNull();
  });

  it('vielleicht doppelt: eigene Frage, Ja und Nein gehen für den angezeigten Mandanten an fibu', async () => {
    const doppelt: BankQuestion = {
      ...FRAGE,
      kind: 'confirm',
      duplicate: true,
      candidates: [
        {
          kind: 'booking',
          id: 'buchung-0',
          title: 'Beispielkunde GmbH',
          sub: 'vom 14.01.2027',
          amountCents: 10_000,
        },
      ],
    };
    belegseite({ fragen: [doppelt] });
    expect(frage().getByRole('heading', { name: 'Ist das dieselbe Buchung?' })).toBeTruthy();
    fireEvent.click(frage().getByRole('button', { name: /^Ja: Beispielkunde GmbH/ }));
    await waitFor(() =>
      expect(aktionen.answerBank).toHaveBeenLastCalledWith(MANDANT, 'buchung-1', {
        type: 'link',
        refId: 'buchung-0',
      }),
    );
    const nein = frage().getByRole<HTMLButtonElement>('button', { name: /es sind zwei Zahlungen/ });
    await waitFor(() => expect(nein.disabled).toBe(false));
    fireEvent.click(nein);
    await waitFor(() =>
      expect(aktionen.answerBank).toHaveBeenLastCalledWith(MANDANT, 'buchung-1', {
        type: 'decline',
      }),
    );
  });

  it('Teilzahlung und Skonto derselben Rechnung: beide zur Wahl, die Kennung bleibt unverändert', async () => {
    belegseite({
      fragen: [
        {
          ...FRAGE,
          kind: 'choose',
          candidates: [
            {
              kind: 'invoice',
              id: 're-1',
              title: 'RE-2027-0001',
              sub: 'Teilzahlung, danach sind noch 2,38 € offen',
              amountCents: 11_900,
              part: true,
            },
            {
              kind: 'invoice',
              id: 're-1:skonto',
              title: 'RE-2027-0001 mit Skonto',
              sub: '2,38 € Skonto',
              amountCents: 11_900,
              discountCents: 238,
            },
          ],
        },
      ],
    });
    expect(frage().getByText('Teilzahlung, danach sind noch 2,38 € offen')).toBeTruthy();
    fireEvent.click(frage().getByRole('button', { name: /mit Skonto/ }));
    await waitFor(() =>
      expect(aktionen.answerBank).toHaveBeenCalledWith(MANDANT, 'buchung-1', {
        type: 'link',
        refId: 're-1:skonto',
      }),
    );
  });

  it('mehr als eine Seite: Zahl aller Fragen, Blättern über die Adresse des Portals', () => {
    belegseite({ fragen: [FRAGE], seite: { page: 2, pages: 3, total: 230 } });
    expect(frage().getByText(/noch 230 Fragen/)).toBeTruthy();
    const nav = within(screen.getByRole('navigation', { name: 'Fragen zum Kontoauszug blättern' }));
    expect(nav.getByText(/Seite 2 von 3/)).toBeTruthy();
    expect(nav.getByRole('link', { name: 'Eine Seite weiter' }).getAttribute('href')).toBe(
      '/portal/taxone/eingang?konto=3#konto',
    );
  });
});

describe('Stapel', () => {
  // Die Konsole zeigt den Stapel mit der Oberfläche von taxone (kein eigener Stapel).
  it('E-Rechnung: Angaben stehen fest, außer sie war nicht eindeutig zu lesen (TX1-EIN-016)', () => {
    const { unmount } = belegseite({ stapel: [eRechnung([])] });
    expect(screen.getAllByText('Beispiel Futter GmbH').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Stimmt nicht\? Ändern/ })).toBeNull();
    unmount();
    belegseite({
      stapel: [
        eRechnung([
          {
            ruleId: 'TX1-EIN-016-UNKLAR',
            message: 'Die E-Rechnung ließ sich nicht eindeutig lesen.',
          } as Stapelbeleg['warnings'][number],
        ]),
      ],
    });
    expect(screen.getByText('Die E-Rechnung ließ sich nicht eindeutig lesen.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Stimmt nicht\? Ändern/ })).toBeTruthy();
  });
});

describe('Alle Belege', () => {
  it('Teilzahlung vom Konto: Der Rest steht unter dem Betrag', () => {
    belegseite({ belege: [beleg(1, { dueCents: 4_900 }), beleg(2)] });
    expect(screen.getAllByText(/^noch 49,00\s€ zu zahlen$/)).toHaveLength(1);
  });

  it('Weitere holt die Suche ab der letzten geladenen Zeile, ohne die Adresse zu ändern', async () => {
    aktionen.findInbound.mockResolvedValue({ ok: true, data: { items: [beleg(51)], total: 51 } });
    belegseite({ belege: Array.from({ length: 50 }, (_, i) => beleg(i + 1)), offen: 51 });
    fireEvent.click(screen.getByRole('button', { name: /^Weitere/ }));
    await waitFor(() => expect(screen.getByText('Lieferant 51')).toBeTruthy());
    expect(aktionen.findInbound).toHaveBeenCalledWith(MANDANT, {
      state: 'open',
      businessUnitId: null,
      offset: 50,
    });
  });
});
