// @vitest-environment jsdom
// Fachkatalog: FIBU-PORTAL-001
// Vertrag fd8688c, taxone 0084326 (f8 6, 8, 15, 16; TX1-BNK-001, TX1-LST-001): Was
// fibu auf der Belegseite liefert, kommt durch die Hülle des Portals bei der
// Mandantin an, und ihre Antwort nennt den angezeigten Mandanten. Echte Oberfläche
// aus @taxone/ui; ersetzt sind nur die Aktionen.
import type { ComponentProps } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BankQuestion, InboundSummary } from '@taxone/core';
import { InboundView } from '@taxone/ui';
import { ShownClientPage, ShownClientProvider } from '@/components/shown-client';
import { TaxoneAnsicht, TaxonePortalProvider } from '../_components/ansicht';

vi.mock('next/navigation', () => ({
  notFound: vi.fn(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/portal/taxone/eingang',
}));

const MANDANT = 'mandant-a';
const KONTAKT = 'kontakt-a';
type Eingang = ComponentProps<typeof InboundView>;

/** Jede Aktion der Ansicht gibt es; geprüft werden die beiden der Kontofragen und die Suche. */
const aktionen = {
  answerBank: vi.fn(),
  undoBank: vi.fn(),
  findInbound: vi.fn(),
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
  vi.unstubAllGlobals();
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
