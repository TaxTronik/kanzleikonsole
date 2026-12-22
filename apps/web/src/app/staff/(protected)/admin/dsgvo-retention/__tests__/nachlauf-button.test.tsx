// @vitest-environment jsdom
// Nachlauf für früher anonymisierte Mandate (DSGVO-MANDATE-ANONYMIZATION-001):
// Erst die Bestätigung löst ihn aus, eine Ablehnung bleibt sichtbar.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ complete: vi.fn() }));

vi.mock('../actions', () => ({
  completeClientAnonymizationAction: h.complete,
  confirmClientAnonymizationAction: vi.fn(),
  confirmPoaSignerAnonymizationAction: vi.fn(),
}));

import { CompleteAnonymizationButton } from '../anonymize-button';

it('führt den Nachlauf erst nach Bestätigung aus und zeigt eine Ablehnung', async () => {
  h.complete.mockResolvedValueOnce({
    ok: false,
    error: 'Der Mandant ist noch nicht anonymisiert.',
  });
  render(<CompleteAnonymizationButton clientId="client-1" />);

  fireEvent.click(screen.getByRole('button', { name: 'Nachlauf ausführen' }));
  const dialog = await screen.findByRole('dialog', { name: 'Nachlauf ausführen' });
  expect(dialog.textContent).toContain('endgültig und unwiderruflich ersetzen');
  expect(h.complete).not.toHaveBeenCalled();

  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Endgültig ersetzen' }));
  });
  await waitFor(() => expect(h.complete).toHaveBeenCalledWith({ clientId: 'client-1' }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Der Mandant ist noch nicht anonymisiert.',
  );
});
