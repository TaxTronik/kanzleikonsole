// @vitest-environment jsdom
// Fachkatalog: FORM-SCHEMA-SNAPSHOT-001
// Vollprüfung 2026-12-21 (M87, M94): passende Eingabetypen für Minimum und Maximum;
// Optionen aus dem gemeinsamen Modul.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { tippe } from '@/components/ui/__tests__/tippen';

const m = vi.hoisted(() => ({ speichern: vi.fn() }));
vi.mock('../../actions', () => ({ saveFormTemplateAction: m.speichern }));

import { FormEditor } from '../editor';

const FELD = {
  key: 'wert',
  label: 'Betrag',
  type: 'MONEY' as 'MONEY' | 'DATE' | 'NUMBER' | 'SELECT',
  required: false,
  helpText: '',
  defaultValue: '',
  minValue: '',
  maxValue: '',
  options: '',
};
const zeige = (feld: Partial<typeof FELD>) =>
  render(
    <FormEditor
      templateId="vorlage"
      revision="stand"
      initialDescription=""
      initialIntroMd=""
      initialFields={[{ ...FELD, ...feld }]}
    />,
  );
const feld = (label: string | RegExp) => screen.getByLabelText<HTMLInputElement>(label);
const gespeichert = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Vorlage speichern' }));
  await waitFor(() => expect(m.speichern).toHaveBeenCalledTimes(1));
  return m.speichern.mock.calls[0]![0].fields[0];
};

beforeEach(() => {
  vi.clearAllMocks();
  m.speichern.mockResolvedValue({ ok: true });
});

describe('FormEditor: Minimum und Maximum', () => {
  it('prüft Geldgrenzen schon am Feld', async () => {
    zeige({});
    tippe(feld(/^Min/), '1.000');
    tippe(feld(/^Max/), '1,234.56');
    expect(feld(/^Max/).inputMode).toBe('decimal');
    expect(feld(/^Max/).getAttribute('aria-invalid')).toBe('true');
    tippe(feld(/^Max/), '2.000,50');
    expect(feld(/^Max/).hasAttribute('aria-invalid')).toBe(false);
    expect(await gespeichert()).toMatchObject({ minValue: '1.000', maxValue: '2.000,50' });
  });

  it('nutzt für Datumsfelder die Datumsauswahl und zeigt alte deutsche Angaben', async () => {
    zeige({ type: 'DATE', minValue: '01.01.2024' });
    expect(feld(/^Min/).type).toBe('date');
    expect(feld(/^Min/).value).toBe('2024-01-01');
    expect(await gespeichert()).toMatchObject({ minValue: '2024-01-01', maxValue: null });
  });

  it('versteckt eine unlesbare alte Datumsgrenze nicht', () => {
    zeige({ type: 'DATE', maxValue: 'Jahresende' });
    expect(feld(/^Max/).value).toBe('Jahresende');
  });

  it('nimmt Grenzen beim Wechsel von Zahl auf Datum nicht mit', async () => {
    zeige({ minValue: '100', maxValue: '200' });
    fireEvent.change(feld('Typ'), { target: { value: 'NUMBER' } });
    expect(feld(/^Min/).value).toBe('100');
    fireEvent.change(feld('Typ'), { target: { value: 'DATE' } });
    expect(await gespeichert()).toMatchObject({ minValue: null, maxValue: null });
  });

  it('Optionen: Rohtext beim Tippen, zerlegt beim Speichern', async () => {
    zeige({ type: 'SELECT' });
    tippe(feld(/^Optionen/), 'klein=Klein (<10 MA)\nmittel=Mittel');
    expect(feld(/^Optionen/).value).toBe('klein=Klein (<10 MA)\nmittel=Mittel');
    expect((await gespeichert()).options).toEqual([
      { value: 'klein', label: 'Klein (<10 MA)' },
      { value: 'mittel', label: 'Mittel' },
    ]);
  });
});
