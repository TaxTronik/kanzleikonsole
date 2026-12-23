// @vitest-environment jsdom
// Vollprüfung 2026-12-21 (H10): eigene Mandantenfelder, Zahl und Geldbetrag.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { tippe } from '@/components/ui/__tests__/tippen';
import { betragOptional } from '@/server/actions/betrag-schema';

const m = vi.hoisted(() => ({ speichern: vi.fn() }));
vi.mock('../../../../admin/custom-fields/actions', () => ({
  saveCustomFieldValuesAction: m.speichern,
}));

import { CustomFieldsForm } from '../custom-fields-form';

const DEFS = (['NUMBER', 'MONEY'] as const).map((type) => ({
  id: type,
  key: type.toLowerCase(),
  label: `Feld ${type}`,
  type,
  helpText: null,
  options: null,
}));
const feld = (type: string) => screen.getByLabelText<HTMLInputElement>(`Feld ${type}`);
/** Während des Speicherns heißt der Knopf anders und ist gesperrt. */
const speichern = () =>
  waitFor(() => {
    const knopf = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Custom-Felder speichern',
    });
    expect(knopf.disabled).toBe(false);
    fireEvent.click(knopf);
  });

beforeEach(() => {
  vi.clearAllMocks();
  // Wie die Action: Sie gibt je gesendetem Feld den gespeicherten Wert zurück.
  m.speichern.mockImplementation(async ({ values }: { values: Record<string, unknown> }) => ({
    ok: true,
    values: Object.fromEntries(
      Object.entries(values).map(([id, wert]) => [id, betragOptional().parse(wert)]),
    ),
  }));
});

describe('Eigene Mandantenfelder: Zahlen', () => {
  it.each<[string, number]>([
    ['1.500', 1500],
    ['2.500,00', 2500],
    ['2500,00', 2500],
    ['12,50', 12.5],
  ])('„%s“ kommt als %s an', async (text, wert) => {
    render(<CustomFieldsForm clientId="mandant" defs={DEFS} initialValues={{}} />);
    for (const { type } of DEFS) tippe(feld(type), text);
    await speichern();
    await waitFor(() => expect(m.speichern).toHaveBeenCalledTimes(1));
    const { values } = m.speichern.mock.calls[0]![0];
    expect(DEFS.map(({ id }) => betragOptional().parse(values[id]))).toEqual([wert, wert]);
  });

  const zeige = (initialValues: Record<string, unknown>) =>
    render(<CustomFieldsForm clientId="mandant" defs={DEFS} initialValues={initialValues} />);
  const gesendet = (aufruf: number) => m.speichern.mock.calls[aufruf]![0].values;

  // Das Eingabefeld rundet auf seine Nachkommastellen. Ein Bestandswert mit mehr
  // Stellen darf sich nicht ändern, nur weil jemand ein anderes Feld speichert.
  it.each([
    [{ NUMBER: 1500.25, MONEY: 1234.5 }, ['1500,25', '1234,50']],
    [{ NUMBER: 0.1234567, MONEY: 1.505 }, ['0,1234567', '1,505']],
  ])('zeigt %o lesbar an und sendet nur berührte Zahlen', async (werte, texte) => {
    zeige(werte);
    expect([feld('NUMBER').value, feld('MONEY').value]).toEqual(texte);
    await speichern();
    await waitFor(() => expect(m.speichern).toHaveBeenCalledTimes(1));
    expect(gesendet(0)).toEqual({});
  });

  it('sendet eine Zahl erneut, wenn sie auf den ersten Stand zurückgesetzt wird', async () => {
    zeige({ NUMBER: 7, MONEY: null });
    for (const [aufruf, text] of ['8', '7'].entries()) {
      tippe(feld('NUMBER'), text);
      await speichern();
      await waitFor(() => expect(m.speichern).toHaveBeenCalledTimes(aufruf + 1));
      expect(gesendet(aufruf)).toEqual({ NUMBER: text });
    }
  });

  it('sendet eine abgewiesene Zahl beim nächsten Versuch wieder und leert ein Feld', async () => {
    m.speichern.mockResolvedValueOnce({ ok: false, error: 'Feld MONEY: Bitte prüfen.' });
    zeige({ NUMBER: 7, MONEY: 12.5 });
    tippe(feld('MONEY'), '');
    await speichern();
    await screen.findByText('Feld MONEY: Bitte prüfen.');
    await speichern();
    await waitFor(() => expect(m.speichern).toHaveBeenCalledTimes(2));
    expect([gesendet(0), gesendet(1)]).toEqual([{ MONEY: '' }, { MONEY: '' }]);
  });
});
