// @vitest-environment jsdom
// Fachkatalog: STBVV-CALCULATION-001
// Vollprüfung 2026-12-21 (H10): Zahlen des Gebührenrechners in deutscher Schreibweise.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
