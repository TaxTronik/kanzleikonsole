// @vitest-environment jsdom
// Fachkatalog: POA-SIGNING-CONFIRMATION-001
//
// Die Unterschriftsseite behauptet einen versendeten Code nur, wenn der Versand
// bestätigt ist. Die Ergebnisse der Action belegt sign-contact-db.test.ts.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { requestSigningOtpAction } from '@/app/staff/(protected)/poa/sign-actions';
import { SignFlow } from '../sign-flow';

vi.mock('@/app/staff/(protected)/poa/sign-actions', () => ({
  requestSigningOtpAction: vi.fn(),
  signPoaAction: vi.fn(),
}));

const FAILED = 'Der Bestätigungscode konnte nicht versendet werden.';
const UNCERTAIN = 'Es ließ sich nicht feststellen, ob der Bestätigungscode angekommen ist.';

async function requestCode(result: Awaited<ReturnType<typeof requestSigningOtpAction>>) {
  vi.mocked(requestSigningOtpAction).mockResolvedValue(result);
  render(<SignFlow token="synthetic-token" signerEmail="anna.muster@example.test" />);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Bestätigungscode per E-Mail anfordern' }));
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

it('bleibt nach gescheitertem Versand bei der Anforderung und nennt den Fehler', async () => {
  await requestCode({ ok: false, error: FAILED });

  expect(await screen.findByText(FAILED)).toBeTruthy();
  expect(
    await screen.findByRole('button', { name: 'Bestätigungscode per E-Mail anfordern' }),
  ).toBeTruthy();
  expect(screen.queryByPlaceholderText('000000')).toBeNull();
});

it('bietet bei unklarem Versand die Eingabe an, ohne den Versand zu behaupten', async () => {
  await requestCode({ ok: false, error: UNCERTAIN, versandUngewiss: true });

  expect(await screen.findByPlaceholderText('000000')).toBeTruthy();
  expect(screen.getByText(UNCERTAIN)).toBeTruthy();
  expect(document.body.textContent).not.toContain('Wir haben einen 6-stelligen Code');

  // Zurück zur Anforderung, ohne die alte Meldung mitzunehmen.
  fireEvent.click(screen.getByRole('button', { name: 'Zurück' }));
  expect(screen.queryByText(UNCERTAIN)).toBeNull();
  expect(
    screen.getByRole('button', { name: 'Bestätigungscode per E-Mail anfordern' }),
  ).toBeTruthy();
});

it('nennt den Versand nach Bestätigung', async () => {
  await requestCode({ ok: true });

  expect(await screen.findByPlaceholderText('000000')).toBeTruthy();
  expect(document.body.textContent).toContain(
    'Wir haben einen 6-stelligen Code an anna.muster@example.test gesendet.',
  );
});
