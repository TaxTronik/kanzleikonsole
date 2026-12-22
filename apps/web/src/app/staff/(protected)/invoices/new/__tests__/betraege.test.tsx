// @vitest-environment jsdom
// Fachkatalog: INV-VAT-TOTALS-001
// Vollprüfung 2026-12-21 (H10): Beträge der Rechnungsanlage in deutscher
// Schreibweise. `type="number"` machte aus „1.500“ 1,50 und verwarf „2.500,00“.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { tippe } from '@/components/ui/__tests__/tippen';
import { betragPflicht } from '@/server/actions/betrag-schema';

const m = vi.hoisted(() => ({ anlegen: vi.fn(), hochladen: vi.fn(), push: vi.fn() }));
vi.mock('../../actions', () => ({
  createInvoiceAction: m.anlegen,
  uploadExternalInvoiceAction: m.hochladen,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: m.push }) }));
vi.mock('@/components/ui/client-combobox', () => ({
  ClientCombobox: ({ onChange }: { onChange?: (c: { id: string; name: string }) => void }) => (
    <button type="button" onClick={() => onChange?.({ id: 'mandant', name: 'Max Beispiel GmbH' })}>
      Mandant wählen
    </button>
  ),
}));

import { ExternalInvoiceForm } from '../external-form';
import { NewInvoiceForm } from '../form';

const DATEN = { initialIssueDate: '2026-12-01', initialDueDate: '2026-12-31' };
const EINGABEN: Array<[string, number]> = [
  ['1.500', 1500],
  ['2.500,00', 2500],
  ['2500,00', 2500],
  ['12,50', 12.5],
];
/** Was der Server aus der gesendeten Angabe liest. */
const gelesen = (gesendet: unknown) => betragPflicht().parse(gesendet);
const feld = (label: RegExp) => screen.getByLabelText<HTMLInputElement>(label);

beforeEach(() => {
  vi.clearAllMocks();
  m.anlegen.mockResolvedValue({ ok: true, invoiceId: 'r1' });
  m.hochladen.mockResolvedValue({ ok: true, id: 'r1' });
});

describe('Rechnung mit Positionen', () => {
  const oeffne = () => {
    render(<NewInvoiceForm {...DATEN} />);
    fireEvent.click(screen.getByRole('button', { name: 'Mandant wählen' }));
    fireEvent.change(feld(/^Betreff/), { target: { value: 'Beratung' } });
    fireEvent.change(feld(/^Beschreibung/), { target: { value: 'Beratung' } });
  };
  const anlegen = () => fireEvent.click(screen.getByRole('button', { name: 'Rechnung anlegen' }));

  it.each(EINGABEN)('Einzelpreis und Menge „%s“ kommen als %s an', async (text, wert) => {
    oeffne();
    tippe(feld(/^Einzelpreis/), text);
    tippe(feld(/^Menge/), text);
    expect(feld(/^Einzelpreis/).value).toBe(text);
    anlegen();
    await waitFor(() => expect(m.anlegen).toHaveBeenCalledTimes(1));
    const [position] = m.anlegen.mock.calls[0]![0].positions;
    expect([gelesen(position.quantity), gelesen(position.unitPrice)]).toEqual([wert, wert]);
  });

  it('die Vorschau rechnet mit dem gelesenen Betrag', () => {
    oeffne();
    tippe(feld(/^Einzelpreis/), '1.500');
    expect(screen.getByText('Netto:').nextElementSibling?.textContent).toMatch(/^1\.500,00/);
    expect(screen.getByText('Brutto:').nextElementSibling?.textContent).toMatch(/^1\.785,00/);
  });

  it('sendet eine mehrdeutige Eingabe nicht ab', async () => {
    oeffne();
    tippe(feld(/^Einzelpreis/), '1,234.56');
    expect(screen.getByText(/Format 1\.234,56/)).toBeTruthy();
    anlegen();
    expect(m.anlegen).not.toHaveBeenCalled();
  });
});

describe('Rechnung aus der Rechnungssoftware', () => {
  it.each(EINGABEN)('Bruttobetrag „%s“ kommt als %s an', async (text, wert) => {
    render(<ExternalInvoiceForm categories={[]} {...DATEN} />);
    fireEvent.change(feld(/^PDF-Datei/), {
      target: { files: [new File(['%PDF-'], 'r.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.change(feld(/^Rechnungsnummer/), { target: { value: 'EXT-1' } });
    fireEvent.change(feld(/^Betreff/), { target: { value: 'Honorar' } });
    tippe(feld(/^Betrag/), text);
    fireEvent.submit(feld(/^Betrag/).form!);
    await waitFor(() => expect(m.hochladen).toHaveBeenCalledTimes(1));
    expect(gelesen(m.hochladen.mock.calls[0]![0].totalAmount)).toBe(wert);
  });
});
