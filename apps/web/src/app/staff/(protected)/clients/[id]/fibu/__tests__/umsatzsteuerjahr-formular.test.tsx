// @vitest-environment jsdom
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-USTVA-001, FIBU-UNIT-001
// Umsatzsteuerjahr anlegen und ändern (_components/vat-year-form.tsx).
// FP-A9-06: Das Formular zeigt die gespeicherten Angaben des gewählten Jahres und
// fragt vor einer Änderung nach. FP-A9-05: Monatszahler mit Dauerfristverlängerung
// erfassen die Vorjahressumme der Sondervorauszahlung mit Begründung.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  setzen: vi.fn(),
  nachfrage: vi.fn(),
  einrichten: vi.fn(),
  jahrAnlegen: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/components/step-up-dialog', () => ({
  withStepUp: (_action: string, run: () => Promise<unknown>) => run(),
}));
vi.mock('@/components/ui/modal', () => ({ confirmDialog: h.nachfrage }));
vi.mock('../_aktionen/einrichtung', () => ({
  umsatzsteuerjahrSetzenAction: h.setzen,
  einrichtenAction: h.einrichten,
  wirtschaftsjahrAnlegenAction: h.jahrAnlegen,
  wirtschaftsjahrSperrenAction: vi.fn(),
}));

import { FibuFeedbackScope } from '../_components/feedback-scope';
import { CreateFiscalYearForm } from '../_components/fiscal-year-forms';
import { SetupForm } from '../_components/setup-form';
import { VatYearForm } from '../_components/vat-year-form';

const CLIENT = '20000000-0000-4000-8000-0000000000c1';
const JAHRE = [
  {
    year: 2026,
    filingMode: 'MONTHLY',
    durationExtension: true,
    specialPrepaymentBase: '11000.00',
    specialPrepaymentBaseNote: 'Voranmeldungen 2025 aus dem Altsystem',
  },
  { year: 2025, filingMode: 'QUARTERLY', durationExtension: false },
];

const feld = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const dauerfrist = () => feld('Dauerfristverlängerung');
const angaben = () =>
  (h.setzen.mock.calls.at(-1)?.[1] as { angaben: unknown } | undefined)?.angaben;

function zeige(defaultYear: number) {
  return render(
    <FibuFeedbackScope>
      <VatYearForm clientId={CLIENT} defaultYear={defaultYear} jahre={JAHRE} />
    </FibuFeedbackScope>,
  );
}

async function speichern() {
  await act(async () => {
    fireEvent.submit(screen.getByRole('button', { name: /^(Speichern|Ändern)$/ }).closest('form')!);
  });
}

beforeEach(() => {
  h.setzen.mockReset().mockResolvedValue({ ok: true });
  h.nachfrage.mockReset().mockResolvedValue(true);
  h.einrichten.mockReset();
  h.jahrAnlegen.mockReset();
});
afterEach(() => cleanup());

describe('FP-A9-06: gespeicherte Angaben', () => {
  it('zeigt Zeitraum, Dauerfrist und Vorjahressumme des gewählten Jahres', () => {
    zeige(2026);
    expect(feld('Voranmeldungszeitraum').value).toBe('MONTHLY');
    expect(dauerfrist().checked).toBe(true);
    expect(feld('Vorjahressumme der Vorauszahlungen').value).toBe('11000,00');
    expect(feld('Begründung der Vorjahressumme').value).toBe(
      'Voranmeldungen 2025 aus dem Altsystem',
    );
  });

  it('wechselt mit dem Jahr; ein neues Jahr verlangt eine Wahl', () => {
    zeige(2026);
    fireEvent.change(feld('Kalenderjahr'), { target: { value: '2025' } });
    expect(feld('Voranmeldungszeitraum').value).toBe('QUARTERLY');
    expect(dauerfrist().checked).toBe(false);
    fireEvent.change(feld('Kalenderjahr'), { target: { value: '2027' } });
    expect(feld('Voranmeldungszeitraum').value).toBe('');
    expect(feld('Voranmeldungszeitraum').required).toBe(true);
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeTruthy();
  });

  it('speichert ohne Änderung die vorhandenen Angaben und fragt nicht nach', async () => {
    zeige(2026);
    await speichern();
    expect(h.nachfrage).not.toHaveBeenCalled();
    expect(h.setzen).toHaveBeenCalledWith(CLIENT, {
      jahr: '2026',
      angaben: {
        filingMode: 'MONTHLY',
        durationExtension: true,
        specialPrepaymentBase: {
          amount: '11000.00',
          note: 'Voranmeldungen 2025 aus dem Altsystem',
        },
      },
    });
  });

  it('nennt vor einer Änderung alten und neuen Stand; Abbrechen speichert nichts', async () => {
    zeige(2026);
    fireEvent.change(feld('Voranmeldungszeitraum'), { target: { value: 'QUARTERLY' } });
    h.nachfrage.mockResolvedValueOnce(false);
    await speichern();
    expect(h.setzen).not.toHaveBeenCalled();
    const frage = String(h.nachfrage.mock.calls[0]?.[0]);
    expect(frage).toMatch(
      /Bisher: monatlich, mit Dauerfristverlängerung, Vorjahressumme 11\.000,00\s€\./,
    );
    expect(frage).toContain('Neu: vierteljährlich, mit Dauerfristverlängerung.');
    await speichern();
    // Die Vorjahressumme gilt nur für Monatszahler mit Dauerfristverlängerung.
    expect(angaben()).toEqual({
      filingMode: 'QUARTERLY',
      durationExtension: true,
      specialPrepaymentBase: null,
    });
  });
});

describe('FP-A9-05: Vorjahressumme der Sondervorauszahlung', () => {
  it('erscheint nur bei „Monatlich“ mit Dauerfristverlängerung', () => {
    zeige(2027);
    const summe = () => screen.queryByLabelText('Vorjahressumme der Vorauszahlungen');
    expect(summe()).toBeNull();
    fireEvent.change(feld('Voranmeldungszeitraum'), { target: { value: 'MONTHLY' } });
    expect(summe()).toBeNull();
    fireEvent.click(dauerfrist());
    expect(summe()).not.toBeNull();
    expect(screen.getByRole('group', { name: 'Sondervorauszahlung' }).textContent).toContain(
      'Grundlage sind die Voranmeldungen 2026.',
    );
    fireEvent.change(feld('Voranmeldungszeitraum'), { target: { value: 'QUARTERLY' } });
    expect(summe()).toBeNull();
  });

  it('sendet Betrag und Begründung; eins ohne das andere hält das Formular auf', async () => {
    zeige(2027);
    fireEvent.change(feld('Voranmeldungszeitraum'), { target: { value: 'MONTHLY' } });
    fireEvent.click(dauerfrist());
    expect(feld('Begründung der Vorjahressumme').required).toBe(false);
    fireEvent.change(feld('Vorjahressumme der Vorauszahlungen'), {
      target: { value: '11.000,00' },
    });
    expect(feld('Begründung der Vorjahressumme').required).toBe(true);
    expect(feld('Begründung der Vorjahressumme').minLength).toBe(10);
    fireEvent.change(feld('Begründung der Vorjahressumme'), {
      target: { value: ' Voranmeldungen 2026 beim Vorberater ' },
    });
    await speichern();
    expect(angaben()).toEqual({
      filingMode: 'MONTHLY',
      durationExtension: true,
      specialPrepaymentBase: { amount: '11000.00', note: 'Voranmeldungen 2026 beim Vorberater' },
    });
  });

  it('ohne Angabe bleibt die Summe weg', async () => {
    zeige(2027);
    fireEvent.change(feld('Voranmeldungszeitraum'), { target: { value: 'MONTHLY' } });
    fireEvent.click(dauerfrist());
    await speichern();
    expect(angaben()).toEqual({ filingMode: 'MONTHLY', durationExtension: true });
  });

  it('die Einrichtung führt Monatszahler mit Dauerfristverlängerung zur Vorjahressumme', async () => {
    h.einrichten.mockResolvedValue({ ok: true, accountsCreated: 812 });
    render(
      <FibuFeedbackScope>
        <SetupForm clientId={CLIENT} clientName="Beispiel GmbH" defaultYear={2027} />
      </FibuFeedbackScope>,
    );
    const einrichten = async () => {
      await act(async () => {
        fireEvent.submit(screen.getByRole('button', { name: /einrichten/ }).closest('form')!);
      });
    };
    await einrichten();
    expect(screen.getByRole('status').textContent).toBe(
      'Buchhaltung eingerichtet: 812 Konten angelegt.',
    );
    fireEvent.change(feld('Voranmeldungszeitraum'), { target: { value: 'MONTHLY' } });
    fireEvent.click(dauerfrist());
    await einrichten();
    expect(screen.getByRole('status').textContent).toContain('Vorjahressumme mit Begründung');
    expect(screen.getByRole('link', { name: 'Vorjahressumme erfassen' }).getAttribute('href')).toBe(
      `/staff/clients/${CLIENT}/fibu/einstellungen#umsatzsteuerjahre`,
    );
  });
});

describe('FP-A2-09: nach dem Anlegen eines Wirtschaftsjahres', () => {
  const bereich = () => screen.queryByRole('region', { name: 'Umsatzsteuerjahr anlegen' });
  async function wirtschaftsjahrAnlegen(antwort: object) {
    h.jahrAnlegen.mockResolvedValue({ ok: true, fiscalYearId: 'fy-1', ...antwort });
    render(
      <FibuFeedbackScope>
        <CreateFiscalYearForm
          clientId={CLIENT}
          units={[{ id: 'b-1', name: 'Beispiel GmbH' }]}
          defaultYear={2027}
        />
      </FibuFeedbackScope>,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Wirtschaftsjahr anlegen' }));
    });
  }

  it('fragt jedes fehlende Umsatzsteuerjahr nacheinander ab', async () => {
    await wirtschaftsjahrAnlegen({ vatYearsMissing: [2027, 2028] });
    expect(screen.getByText('Wirtschaftsjahr angelegt.')).toBeTruthy();
    expect(bereich()?.textContent).toContain('Für 2027 und 2028 fehlt noch das Umsatzsteuerjahr.');
    expect(feld('Kalenderjahr').value).toBe('2027');
    expect(feld('Kalenderjahr').readOnly).toBe(true);
    expect(feld('Voranmeldungszeitraum').value).toBe('');
    fireEvent.change(feld('Voranmeldungszeitraum'), { target: { value: 'QUARTERLY' } });
    await speichern();
    expect(h.setzen).toHaveBeenCalledWith(CLIENT, {
      jahr: '2027',
      angaben: { filingMode: 'QUARTERLY', durationExtension: false },
    });
    expect(bereich()?.textContent).toContain('Für 2028 fehlt noch das Umsatzsteuerjahr.');
    expect(feld('Kalenderjahr').value).toBe('2028');
    expect(screen.getByText('Umsatzsteuerjahr 2027 gespeichert.')).toBeTruthy();
    fireEvent.change(feld('Voranmeldungszeitraum'), { target: { value: 'ANNUAL' } });
    await speichern();
    expect(bereich()).toBeNull();
  });

  it('fragt nichts ab, wenn keines fehlt', async () => {
    await wirtschaftsjahrAnlegen({ vatYearsMissing: [] });
    expect(bereich()).toBeNull();
  });
});

describe('Hinweise des Dienstes nach dem Wechsel', () => {
  it('zeigt sie als Warnung mit dem Weg zu den Voranmeldungen', async () => {
    const hinweis = 'Voranmeldungen für 2026-01 passen nicht mehr zum Voranmeldungszeitraum 2026.';
    h.setzen.mockResolvedValue({ ok: true, warnings: [hinweis] });
    zeige(2026);
    fireEvent.change(feld('Voranmeldungszeitraum'), { target: { value: 'QUARTERLY' } });
    await speichern();
    const meldung = screen.getByRole('status');
    expect(meldung.textContent).toContain('Umsatzsteuerjahr 2026 gespeichert.');
    expect(meldung.textContent).toContain(hinweis);
    expect(
      screen.getByRole('link', { name: 'Zu den Voranmeldungen 2026' }).getAttribute('href'),
    ).toBe(`/staff/clients/${CLIENT}/fibu/steuern?year=2026`);
  });
});
