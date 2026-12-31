// @vitest-environment jsdom
// Fachkatalog: STBVV-CALCULATION-001
// Vollprüfung 2026-12-21 (H10): Zahlen des Gebührenrechners in deutscher Schreibweise.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STBVV_VERSION } from '@taxtronik/tax';
import { tippe } from '@/components/ui/__tests__/tippen';

const m = vi.hoisted(() => ({ speichern: vi.fn() }));
vi.mock('../actions', () => ({
  saveStbvvQuoteAction: m.speichern,
  createStbvvDraftAction: vi.fn(),
}));

import { FeeCalculatorForm } from '../calculator-form';

const feld = (label: RegExp) => screen.getByLabelText<HTMLInputElement>(label);

beforeEach(() => {
  vi.clearAllMocks();
  m.speichern.mockResolvedValue({ ok: true });
  render(<FeeCalculatorForm canSave fixedClient={{ id: 'mandant', name: 'Max Beispiel GmbH' }} />);
  fireEvent.click(screen.getByRole('button', { name: /^Gebührenposition hinzufügen/ }));
  fireEvent.change(feld(/^Angelegenheit/), { target: { value: 'Einkommensteuer 2025' } });
  fireEvent.change(feld(/^Wertberechnung/), { target: { value: 'Summe der Einkünfte geprüft' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /^Aktueller Rechtsstand/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /^Gegenstandswerte/ }));
});

describe('Gebührenrechner: Zahleneingabe', () => {
  it.each<[string, number]>([
    ['1.500', 1500],
    ['2.500,00', 2500],
    ['2500,00', 2500],
    ['12,50', 12.5],
  ])('Ausgangswert „%s“ rechnet mit %s', async (text, wert) => {
    tippe(feld(/^Ausgangswert/), text);
    expect(feld(/^Ausgangswert/).value).toBe(text);
    fireEvent.click(screen.getByRole('button', { name: 'Im Mandat speichern' }));
    await waitFor(() => expect(m.speichern).toHaveBeenCalledTimes(1));
    expect(m.speichern.mock.calls[0]![2].lines[0].rawValue).toBe(wert);
  });

  it('lässt ein Vorzeichen nur zu, wo der Tatbestand es kennt', async () => {
    tippe(feld(/^Ausgangswert/), '-1.500,00');
    expect(feld(/^Ausgangswert/).validity.valid).toBe(false);
    fireEvent.change(feld(/^Gebührentatbestand/), { target: { value: '24-1-3' } });
    tippe(feld(/^Ausgangswert/), '-1.500,00');
    expect(feld(/^Ausgangswert/).validity.valid).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Im Mandat speichern' }));
    await waitFor(() => expect(m.speichern).toHaveBeenCalledTimes(1));
    expect(m.speichern.mock.calls[0]![2].lines[0].rawValue).toBe(-1500);
  });

  it('Zähler und Anzahl lesen dieselbe Schreibweise', async () => {
    // Buchführung je Monat: nur dort sind mehrere Einheiten zulässig.
    fireEvent.change(feld(/^Gebührentatbestand/), { target: { value: '33-1' } });
    tippe(feld(/^Ausgangswert/), '100.000');
    tippe(feld(/^Gewählter Zähler/), '2,5');
    tippe(feld(/^Anzahl/), '1.000');
    fireEvent.click(screen.getByRole('button', { name: 'Im Mandat speichern' }));
    await waitFor(() => expect(m.speichern).toHaveBeenCalledTimes(1));
    expect(m.speichern.mock.calls[0]![2].lines[0]).toMatchObject({
      rawValue: 100000,
      rate: 2.5,
      quantity: 1000,
    });
  });

  it('nennt den Rahmen in der Schreibweise des Feldes', () => {
    fireEvent.change(feld(/^Gebührentatbestand/), { target: { value: '13' } });
    tippe(feld(/^Gewählter Betrag \(16,5–41 €\)/), '16');
    tippe(feld(/^Zusammengefasste Minuten/), '15');
    fireEvent.click(screen.getByRole('button', { name: 'Berechnen' }));
    expect(screen.getByRole('status').textContent).toBe('Satz außerhalb des Rahmens 16,5–41.');
  });

  it('rechnet mit einer mehrdeutigen Eingabe nicht weiter', () => {
    tippe(feld(/^Ausgangswert/), '1,234.56');
    expect(feld(/^Ausgangswert/).value).toBe('1,234.56');
    expect(feld(/^Ausgangswert/).getAttribute('aria-invalid')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Im Mandat speichern' }));
    expect(m.speichern).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toMatch(/Berechnungsgrundlage/);
  });

  it('übernimmt beim Wechsel des Tatbestands den neuen Mindestsatz ins Feld', () => {
    tippe(feld(/^Gewählter Zähler/), '4');
    fireEvent.change(feld(/^Gebührentatbestand/), { target: { value: '24-1-2' } });
    expect(feld(/^Gewählter (Zähler|Betrag)/).value).not.toBe('4');
  });
});

// Schlussprüfung 2026-12-22: Was das Formular nicht mehr zeigt, rechnet auch nicht mit.
describe('Gebührenrechner: Angaben eines früheren Tatbestands', () => {
  const tatbestand = (id: string) =>
    fireEvent.change(feld(/^Gebührentatbestand/), { target: { value: id } });
  const gespeichert = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Im Mandat speichern' }));
    await waitFor(() => expect(m.speichern).toHaveBeenCalledTimes(1));
    return m.speichern.mock.calls[0]![2];
  };

  it.each([
    ['13', /^Zusammengefasste Minuten/, '30', { minutes: 30 }],
    ['4', /^Manuell ermittelter Nettobetrag/, '250,00', { manualAmount: 250 }],
  ])(
    'rechnet nach dem Wechsel auf § %s ohne die frühere Anzahl',
    async (ziel, name, text, wert) => {
      tatbestand('34-2');
      tippe(feld(/^Anzahl/), '12');
      tatbestand(ziel);
      expect(screen.queryByLabelText(/^Anzahl/)).toBeNull();
      tippe(feld(name), text);
      const [position] = (await gespeichert()).lines;
      // Die Meldung folgt erst auf die Antwort der Aktion, nicht schon auf ihren Aufruf.
      await waitFor(() =>
        expect(screen.getByRole('status').textContent).toMatch(/^Kalkulation unveränderlich/),
      );
      expect(position).toMatchObject({ feeId: ziel, ...wert });
      expect(position.quantity ?? 1).toBe(1);
    },
  );

  it('sendet einen geleerten Ausgangswert nach dem Wechsel nicht mit', async () => {
    tippe(feld(/^Ausgangswert/), '');
    tatbestand('13');
    tippe(feld(/^Zusammengefasste Minuten/), '15');
    const [position] = (await gespeichert()).lines;
    expect(position.rawValue).toBeUndefined();
  });

  it('sendet den Betrag einer früheren Auslagenart nicht mit', async () => {
    tippe(feld(/^Ausgangswert/), '10.000');
    fireEvent.click(screen.getByRole('button', { name: 'Auslage hinzufügen' }));
    const auslage = within(screen.getByRole('group', { name: 'Auslage 1' }));
    const art = auslage.getByLabelText('Art');
    fireEvent.change(art, { target: { value: 'ACTUAL' } });
    tippe(auslage.getByLabelText('Tatsächlicher Betrag (€)'), 'viel');
    fireEvent.change(art, { target: { value: 'POST_PERCENT' } });
    fireEvent.change(auslage.getByLabelText('Angelegenheit'), {
      target: { value: 'Einkommensteuer 2025' },
    });
    fireEvent.change(auslage.getByLabelText(/^Anspruchsvoraussetzung/), {
      target: { value: 'Pauschale nach Aktenlage' },
    });
    const [auslageDaten] = (await gespeichert()).expenses;
    expect(auslageDaten).toMatchObject({ kind: 'POST_PERCENT' });
    expect(auslageDaten.amount).toBeUndefined();
  });

  it('rechnet eine Beratung nicht an, die keine Position mehr ist', async () => {
    tatbestand('21-1');
    tippe(feld(/^Ausgangswert/), '10.000');
    fireEvent.click(screen.getByRole('button', { name: /^Gebührenposition hinzufügen/ }));
    const zweite = within(screen.getByRole('group', { name: 'Position 2' }));
    fireEvent.change(zweite.getByLabelText(/^Angelegenheit/), { target: { value: 'ESt 2025' } });
    tippe(zweite.getByLabelText(/^Ausgangswert/), '10.000');
    fireEvent.change(zweite.getByLabelText(/^Wertberechnung/), {
      target: { value: 'Summe der Einkünfte geprüft' },
    });
    const anrechnung = zweite.getByLabelText<HTMLSelectElement>(/^Beratung aus dieser/);
    fireEvent.change(anrechnung, { target: { value: anrechnung.options[1]!.value } });
    const erste = within(screen.getByRole('group', { name: 'Position 1' }));
    fireEvent.change(erste.getByLabelText(/^Gebührentatbestand/), { target: { value: '22-1' } });
    expect(anrechnung.selectedOptions[0]!.textContent).toBe('Keine Anrechnung ausgewählt');
    expect((await gespeichert()).lines[1].creditFromLineId).toBeUndefined();
  });

  it('zeigt den Rechenweg mit Dezimalkomma', () => {
    tippe(feld(/^Ausgangswert/), '10.000,50');
    tippe(feld(/^Gewählter Zähler/), '4,5');
    fireEvent.click(screen.getByRole('button', { name: 'Berechnen' }));
    const absaetze = screen.getByText('Berechnung').closest('details')!.querySelectorAll('p');
    const rechenweg = [...absaetze].map((p) => p.textContent).join('\n');
    expect(rechenweg).toContain('Gegenstandswert 10000,5.');
    expect(rechenweg).toContain('× 4,5/10');
    expect(rechenweg).not.toMatch(/\d\.\d/);
  });
});

// Abschlussprüfung 2026-12-25: Mehrfache Leerzeichen sind in der Auswahl nicht erkennbar.
describe('Gebührenrechner: Angelegenheit einer Auslage', () => {
  it.each(['Einkommensteuer  2025', ' Einkommensteuer 2025 ', 'Einkommensteuer 2025'])(
    'berechnet und speichert die angebotene Angelegenheit zu „%s“',
    async (bezeichnung) => {
      fireEvent.change(feld(/^Angelegenheit/), { target: { value: bezeichnung } });
      tippe(feld(/^Ausgangswert/), '10.000');
      fireEvent.click(screen.getByRole('button', { name: 'Auslage hinzufügen' }));
      const auslage = within(screen.getByRole('group', { name: 'Auslage 1' }));
      const auswahl = auslage.getByLabelText<HTMLSelectElement>('Angelegenheit');
      expect([...auswahl.options].map((o) => o.text)).toEqual([
        'Bitte wählen',
        'Einkommensteuer 2025',
      ]);
      fireEvent.change(auswahl, { target: { value: auswahl.options[1]!.value } });
      expect(auswahl.selectedIndex).toBe(1);
      fireEvent.change(auslage.getByLabelText(/^Anspruchsvoraussetzung/), {
        target: { value: 'Pauschale nach Aktenlage' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Berechnen' }));
      expect(screen.getByRole('status').textContent).toBe('');
      expect(screen.getByRole('heading', { name: /^Kalkulation · / })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Im Mandat speichern' }));
      await waitFor(() => expect(m.speichern).toHaveBeenCalledTimes(1));
    },
  );
});

describe('Gebührenrechner: Kopie mit mehrfachen Leerzeichen', () => {
  it('zeigt die gespeicherte Angelegenheit der Auslage ausgewählt', () => {
    cleanup();
    render(
      <FeeCalculatorForm
        canSave
        template={{
          title: 'Kopie',
          input: {
            lawVersion: STBVV_VERSION,
            currentLawConfirmed: true,
            matterReviewConfirmed: true,
            lines: [
              {
                id: 'gebuehr',
                feeId: '24-1-1',
                matter: 'Einkommensteuer  2025',
                rate: 1,
                rawValue: 10000,
                quantity: 1,
                justification: 'Summe der Einkünfte geprüft',
              },
            ],
            expenses: [
              {
                id: 'post',
                matter: 'Einkommensteuer  2025',
                kind: 'POST_PERCENT',
                justification: 'Pauschale nach Aktenlage',
              },
            ],
            vatRate: 19,
          },
        }}
      />,
    );
    const auslage = within(screen.getByRole('group', { name: 'Auslage 1' }));
    expect(auslage.getByLabelText<HTMLSelectElement>('Angelegenheit').selectedIndex).toBe(1);
  });
});
