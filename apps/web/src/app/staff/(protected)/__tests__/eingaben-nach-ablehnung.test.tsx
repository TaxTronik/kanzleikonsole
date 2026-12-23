// @vitest-environment jsdom
// Fachkatalog: GWG-RISK-REVIEW-001, GWG-SCREENING-001, DSGVO-CONSENT-SNAPSHOT-001
// Nach einer Ablehnung zeigt das Formular weiter genau das, was gesendet wurde:
// Ein zweiter Klick ohne Korrektur überträgt dieselben Werte. Reacts Formular-
// Reset leerte Textfelder und stellte Auswahlfelder auf die Vorbelegung zurück.
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ call: vi.fn() }));

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../admin/privacy/actions', () => ({ savePrivacyConfigAction: h.call }));
vi.mock('../clients/[id]/privacy/actions', () => ({ saveConsentAction: h.call }));
vi.mock('../clients/[id]/gwg/owner-actions', () => ({ addGwgPersonAction: h.call }));
vi.mock('../clients/[id]/gwg/actions', () => ({
  submitCheckForReviewAction: h.call,
  verifyCheckAction: h.call,
  rejectCheckAction: h.call,
}));
vi.mock('../admin/settings/actions', () => ({ saveLegalAction: h.call }));
vi.mock('../absences/actions', () => ({
  reportAbsenceAction: h.call,
  createVacationRequestAction: h.call,
}));

import { ACTION_UNCONFIRMED } from '@/lib/call-action';
import { AbsenceForm } from '../absences/absence-form';
import { VacationForm } from '../absences/vacation-form';
import { PrivacyConfigForm } from '../admin/privacy/config-form';
import { LegalForm } from '../admin/settings/legal-form';
import { GwgDecisionForms } from '../clients/[id]/gwg/decision-forms';
import { GwgEditStateProvider } from '../clients/[id]/gwg/edit-state-context';
import { GwgShownClientKind } from '../clients/[id]/gwg/shown-check';
import { NewGwgPersonForm } from '../clients/[id]/gwg/new-gwg-person-form';
import { ConsentEditor } from '../clients/[id]/privacy/consent-editor';

type Feld = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const feld = (label: string | RegExp) => screen.getByLabelText<Feld>(label);

interface Fall {
  name: string;
  formular: ReactElement;
  vorher?: () => void;
  werte: Array<[label: string | RegExp, wert: string]>;
  senden: string;
}

const FAELLE: Fall[] = [
  {
    name: 'Datenschutzangaben der Kanzlei',
    formular: (
      <PrivacyConfigForm
        initial={{
          responsibleBody: 'Alt',
          dpoContact: '',
          supervisoryAuthority: '',
          privacyContact: '',
          drittlandServices: '',
        }}
        revision="stand-1"
      />
    ),
    werte: [
      [/^Verantwortliche Stelle/, 'Kanzlei Muster, Hauptstr. 1'],
      [/^Datenschutz-\/Widerrufskontakt/, 'datenschutz@example.test'],
    ],
    senden: 'Speichern',
  },
  {
    name: 'Einwilligungsstand',
    formular: (
      <ConsentEditor
        clientId="client-1"
        currentConsentId={undefined}
        contacts={[{ id: 'contact-1', fullName: 'Anna Muster' }]}
        options={[]}
      />
    ),
    werte: [
      [/^Unterschrift/, 'Anna Muster'],
      [/^Zugeordnete Kontaktperson/, 'contact-1'],
      [/^Notiz/, 'Papierformular in der Akte'],
    ],
    senden: 'Einwilligungsstand speichern',
  },
  {
    name: 'neue GwG-Person',
    formular: (
      <GwgShownClientKind kind="JURPERS">
        <GwgEditStateProvider initialStatus="DRAFT">
          <NewGwgPersonForm checkId="check-1" clientId="client-1" />
        </GwgEditStateProvider>
      </GwgShownClientKind>
    ),
    vorher: () => {
      fireEvent.click(screen.getByRole('button', { name: 'Neue Person erfassen' }));
      fireEvent.click(screen.getByLabelText('Gesetzliche Vertretung'));
      fireEvent.click(screen.getByLabelText('Wirtschaftlich berechtigt'));
    },
    werte: [
      ['Name', 'Anna Muster'],
      ['Geburtsdatum', '1980-02-01'],
      ['Geburtsort', 'Alsfeld'],
      ['Staatsangehörigkeit', 'DE'],
      ['Wohnsitz', 'Hauptstr. 1, 36304 Alsfeld'],
      ['PEP-Status', 'true'],
      ['Anteil (%)', '30'],
    ],
    senden: 'Person speichern',
  },
  {
    name: 'GwG-Ablehnung mit Begründung',
    formular: (
      <GwgShownClientKind kind="JURPERS">
        <GwgEditStateProvider initialStatus="IN_REVIEW">
          <GwgDecisionForms
            checkId="check-1"
            clientId="client-1"
            status="IN_REVIEW"
            reviewSubmittedAt={null}
            canVerify
            reviewSnapshotHash="hash-1"
          />
        </GwgEditStateProvider>
      </GwgShownClientKind>
    ),
    werte: [['Ablehnungsgrund', 'Ausweis der Vertretung fehlt.']],
    senden: 'Ablehnen',
  },
  {
    name: 'Abwesenheit',
    formular: <AbsenceForm />,
    werte: [
      ['Art', 'OTHER'],
      ['Erster Tag', '2027-01-04'],
      [/^Grund/, 'Fortbildung'],
    ],
    senden: 'Abwesenheit melden',
  },
  {
    name: 'Urlaubsantrag',
    formular: <VacationForm />,
    werte: [
      [/^Von/, '2027-02-01'],
      [/^Bis/, '2027-02-05'],
    ],
    senden: 'Antrag stellen',
  },
];

beforeEach(() => {
  h.call.mockReset().mockResolvedValue({ ok: false, error: 'Bitte später erneut versuchen.' });
});

describe('Eingaben nach einer Ablehnung', () => {
  it.each(FAELLE)('$name', async ({ formular, vorher, werte, senden }) => {
    render(formular);
    vorher?.();
    for (const [label, wert] of werte) {
      fireEvent.change(feld(label), { target: { value: wert } });
    }
    const klick = () =>
      act(async () => {
        fireEvent.click(screen.getByRole('button', { name: senden }));
      });
    await klick();
    expect(await screen.findByText('Bitte später erneut versuchen.')).toBeTruthy();
    expect(werte.map(([label]) => feld(label).value)).toEqual(werte.map(([, wert]) => wert));

    await klick();
    const [erste, zweite] = h.call.mock.calls.map(([, data]) => [...(data as FormData)]);
    expect(zweite).toEqual(erste);
  });

  it('Verifizieren: Die persönliche Bestätigung gilt genau für den angezeigten Prüfstand', async () => {
    const entscheidung = (reviewSnapshotHash: string) => (
      <GwgShownClientKind kind="JURPERS">
        <GwgEditStateProvider initialStatus="IN_REVIEW">
          <GwgDecisionForms
            checkId="check-1"
            clientId="client-1"
            status="IN_REVIEW"
            reviewSubmittedAt={null}
            canVerify
            reviewSnapshotHash={reviewSnapshotHash}
          />
        </GwgEditStateProvider>
      </GwgShownClientKind>
    );
    const { rerender } = render(entscheidung('hash-1'));
    const bestaetigung = screen.getByRole<HTMLInputElement>('checkbox');
    fireEvent.click(bestaetigung);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Verifizieren/ }));
    });
    expect(h.call).toHaveBeenCalledOnce();
    expect(screen.getByRole<HTMLInputElement>('checkbox').checked).toBe(true);

    rerender(entscheidung('hash-2'));
    expect(screen.getByRole<HTMLInputElement>('checkbox').checked).toBe(false);
  });

  it('Einstellungen: Verbindungsabbruch als Meldung im Formular', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    h.call.mockRejectedValue(new TypeError('Failed to fetch'));
    render(<LegalForm initial={{ impressumUrl: '', privacyUrl: '' }} revision="stand-1" />);
    const url = feld('Impressum-URL');
    fireEvent.change(url, { target: { value: 'https://kanzlei.example/impressum' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    });
    expect(await screen.findByText(ACTION_UNCONFIRMED)).toBeTruthy();
    expect(feld('Impressum-URL').value).toBe('https://kanzlei.example/impressum');
    vi.restoreAllMocks();
  });
});
