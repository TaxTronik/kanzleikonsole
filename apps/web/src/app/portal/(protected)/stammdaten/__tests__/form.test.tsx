// @vitest-environment jsdom
// Die Bestätigung verspricht nur, was die Seite hält: Eine Nachricht verschickt
// die Kanzlei nicht, das Ergebnis steht im Verlauf derselben Seite.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ submit: vi.fn() }));
vi.mock('../actions', () => ({ submitMasterChangeAction: h.submit }));

import { StammdatenForm } from '../form';

it('verweist nach dem Einreichen auf den Verlauf', async () => {
  h.submit.mockResolvedValue({ ok: true });
  render(
    <StammdatenForm
      clientId="mandant-1"
      current={{
        name: 'Max Beispiel GmbH',
        street: '',
        postalCode: '',
        city: '',
        countryIso: 'DE',
        invoiceEmail: '',
      }}
      disabled={false}
      instanzName="Kanzlei Beispiel"
    />,
  );
  fireEvent.change(screen.getByLabelText('Ort'), { target: { value: 'Berlin' } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Änderung einreichen' }));
  });
  expect(screen.getByText(/wurde an Kanzlei Beispiel übermittelt/).textContent).toBe(
    'Ihre Änderung wurde an Kanzlei Beispiel übermittelt. Das Ergebnis steht nach der Prüfung im Verlauf.',
  );
});
