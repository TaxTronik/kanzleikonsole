// @vitest-environment jsdom
// Fachkatalog: FIBU-AKTEUR-001
//
// Sperren und „Zugang neu vergeben“: Bricht die Verbindung ab, bleibt die Liste
// stehen und nennt den offenen Ausgang. Ohne `callAction` reichte React den
// Fehler an die Fehlergrenze, und die ganze Seite verschwand.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTION_UNCONFIRMED } from '@/lib/call-action';

const h = vi.hoisted(() => ({ aktiv: vi.fn(), zugang: vi.fn() }));

vi.mock('@/components/ui/modal', () => ({ confirmDialog: async () => true }));
vi.mock('../actions', () => ({
  prueferkontoAktivSetzenAction: h.aktiv,
  prueferkontoZugangNeuAction: h.zugang,
}));

import { PrueferkontoAktionen } from '../konten';

const USER = '44444444-4444-4444-8444-444444444444';

async function klick(name: string) {
  render(
    <PrueferkontoAktionen
      userId={USER}
      name="Erika Beispiel"
      email="pruefer@finanzamt.example"
      aktiv
    />,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('Bedienelemente der Prüferkonten', () => {
  it.each([
    ['Sperren', h.aktiv],
    ['Zugang neu vergeben', h.zugang],
  ])('%s: ein Abbruch der Verbindung steht neben den Schaltflächen', async (name, action) => {
    action.mockRejectedValue(new TypeError('Failed to fetch'));
    await klick(name);
    expect(screen.getByRole('alert').textContent).toBe(ACTION_UNCONFIRMED);
    expect(screen.getByRole('button', { name })).toHaveProperty('disabled', false);
  });

  it('zeigt das neue erste Passwort und eine Ablehnung', async () => {
    h.zugang.mockResolvedValue({ ok: true, initialPassword: 'Beispiel-Passwort' });
    await klick('Zugang neu vergeben');
    expect(screen.getByText('Beispiel-Passwort')).toBeTruthy();
    h.zugang.mockResolvedValue({ ok: false, error: 'Dieses Prüferkonto gibt es nicht.' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Zugang neu vergeben' }));
    });
    expect(screen.getByRole('alert').textContent).toBe('Dieses Prüferkonto gibt es nicht.');
    expect(screen.queryByText('Beispiel-Passwort')).toBeNull();
  });
});
