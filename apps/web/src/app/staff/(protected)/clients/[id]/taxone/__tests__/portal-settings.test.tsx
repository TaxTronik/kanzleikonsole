// @vitest-environment jsdom
// Fachkatalog: FIBU-PORTAL-001
//
// Bricht die Verbindung beim Freischalten oder Speichern ab, bleibt die Seite
// mit ihren Eingaben stehen und nennt den offenen Ausgang.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACTION_UNCONFIRMED } from '@/lib/call-action';
import { PortalSettings } from '../_components/portal-settings';

const actions = {
  setTaxonePortal: vi.fn(),
  saveBankAccount: vi.fn(),
  assignMoneyAccount: vi.fn(),
};

afterEach(() => vi.restoreAllMocks());

describe('Freischaltung von taxone im Portal', () => {
  it('meldet Abbruch der Verbindung und Ablehnung neben der Schaltfläche', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <PortalSettings
        portalEnabled={false}
        changedAt={null}
        accounts={[]}
        moneyAccountKeys={[]}
        darfVerwalten
        actions={actions}
      />,
    );
    const knopf = screen.getByRole('button', { name: 'Für den Mandanten freischalten' });
    const klick = () =>
      act(async () => {
        fireEvent.click(knopf);
      });
    actions.setTaxonePortal.mockRejectedValue(new TypeError('Failed to fetch'));
    await klick();
    expect(actions.setTaxonePortal).toHaveBeenCalledWith(true);
    expect(screen.getByRole('alert').textContent).toBe(ACTION_UNCONFIRMED);
    expect(knopf).toHaveProperty('disabled', false);
    actions.setTaxonePortal.mockResolvedValue({ ok: false, error: 'Nicht erlaubt.' });
    await klick();
    expect(screen.getByRole('alert').textContent).toBe('Nicht erlaubt.');
    actions.setTaxonePortal.mockResolvedValue({ ok: true });
    await klick();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
