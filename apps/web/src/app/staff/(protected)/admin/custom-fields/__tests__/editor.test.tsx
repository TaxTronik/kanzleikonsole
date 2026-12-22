// @vitest-environment jsdom
// Vollprüfung 2026-12-21 (M94): Optionen eines Auswahlfelds zeichenweise eintippen.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { tippe } from '@/components/ui/__tests__/tippen';

const m = vi.hoisted(() => ({ speichern: vi.fn() }));
vi.mock('../actions', () => ({ saveFieldDefAction: m.speichern, deleteFieldDefAction: vi.fn() }));

import { CustomFieldsEditor } from '../editor';

const TEXT = 'klein=Klein (<10 MA)\nmittel=Mittel';
const optionen = () => screen.getByLabelText<HTMLTextAreaElement>(/^Optionen/);
const speichern = () => fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
const FELD = {
  id: 'f1',
  key: 'groesse',
  label: 'Größe',
  type: 'SELECT' as const,
  helpText: null,
  appliesTo: [],
  options: [
    { value: 'klein', label: 'Klein' },
    { value: 'gross', label: 'gross' },
  ],
  active: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  // Eine Ablehnung hält das Formular offen (sonst lädt der Editor die Seite neu).
  m.speichern.mockResolvedValue({ ok: false, error: 'Test' });
});

describe('Optionen eines Auswahlfelds', () => {
  it('bleiben beim Tippen stehen und werden erst beim Speichern zerlegt', async () => {
    render(<CustomFieldsEditor initial={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Neues Feld' }));
    fireEvent.change(screen.getByLabelText('Bezeichnung'), { target: { value: 'Größe' } });
    fireEvent.change(screen.getByLabelText('Typ'), { target: { value: 'SELECT' } });
    tippe(optionen(), TEXT);
    expect(optionen().value).toBe(TEXT);
    speichern();
    await waitFor(() => expect(m.speichern).toHaveBeenCalledTimes(1));
    expect(m.speichern.mock.calls[0]![0].options).toEqual([
      { value: 'klein', label: 'Klein (<10 MA)' },
      { value: 'mittel', label: 'Mittel' },
    ]);
  });

  it('zeigen den gespeicherten Stand und lassen sich ergänzen', async () => {
    render(<CustomFieldsEditor initial={[FELD]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }));
    expect(optionen().value).toBe('klein=Klein\ngross');
    tippe(optionen(), 'klein=Klein\ngross\n\n mittel = Mittel ');
    speichern();
    await waitFor(() => expect(m.speichern).toHaveBeenCalledTimes(1));
    expect(m.speichern.mock.calls[0]![0].options).toEqual([
      { value: 'klein', label: 'Klein' },
      { value: 'gross', label: 'gross' },
      { value: 'mittel', label: 'Mittel' },
    ]);
  });
});
