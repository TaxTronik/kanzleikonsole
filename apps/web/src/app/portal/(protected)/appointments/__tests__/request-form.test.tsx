// @vitest-environment jsdom
// Fachkatalog: APPT-BERLIN-WALLCLOCK-001
// Terminanfrage im Portal: Der Papierkorb entfernt genau den Wunsch seiner
// Zeile, und die Bestätigung bleibt nach dem Schließen des Formulars sichtbar.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ create: vi.fn(), refresh: vi.fn() }));
vi.mock('next/dynamic', async () => {
  const { DateTimePicker } = await import('@/components/datetime-picker');
  return { default: () => DateTimePicker };
});
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: h.refresh }),
}));
vi.mock('../actions', () => ({ createAppointmentRequestAction: h.create }));

import { ShownClientProvider } from '@/components/shown-client';
import { AppointmentRequestForm } from '../request-form';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-07-01T10:00:00Z'));
  h.create.mockReset();
  h.refresh.mockReset();
});
afterEach(() => vi.useRealTimers());

function open() {
  render(
    <ShownClientProvider clientId="mandant-a">
      <AppointmentRequestForm staffOptions={[]} />
    </ShownClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Anfragen' }));
}
const addWish = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Weiteren Wunschtermin hinzufügen' }));
const removeWish = (position: number) =>
  fireEvent.click(screen.getByRole('button', { name: `Wunsch ${position} entfernen` }));
const send = () =>
  act(async () => {
    fireEvent.submit(document.querySelector('form')!);
  });
const slots = () =>
  Object.fromEntries(
    [...(h.create.mock.calls.at(-1)![1] as FormData)].filter(([name]) => name.startsWith('slot')),
  );

it('entfernt den mittleren Wunsch und sendet die beiden anderen', async () => {
  h.create.mockResolvedValue({ ok: false, error: 'Bitte später erneut versuchen.' });
  open();
  addWish();
  addWish();
  removeWish(2);
  await send();
  expect((h.create.mock.calls[0]![1] as FormData).get('shownClientId')).toBe('mandant-a');
  expect(slots()).toEqual({
    slot0_starts: '2026-07-02T10:00',
    slot0_ends: '2026-07-02T11:00',
    slot1_starts: '2026-07-04T10:00',
    slot1_ends: '2026-07-04T11:00',
  });

  // Der nächste Wunsch schlägt keinen schon angebotenen Tag vor.
  addWish();
  await send();
  expect(slots()).toMatchObject({
    slot1_starts: '2026-07-04T10:00',
    slot2_starts: '2026-07-05T10:00',
  });
});

it('entfernt auch den ersten Wunsch, aber nie den letzten verbliebenen', () => {
  open();
  expect(screen.queryByRole('button', { name: /entfernen/ })).toBeNull();
  addWish();
  removeWish(1);
  expect(screen.getByLabelText<HTMLInputElement>('Beginn').value).toBe('03.07.2026 10:00');
  expect(screen.queryByRole('button', { name: /entfernen/ })).toBeNull();
});

it('ordnet eine Fehlermeldung nach dem Entfernen keinem anderen Wunsch zu', async () => {
  const message = 'Der Wunschtermin muss in der Zukunft liegen.';
  h.create.mockImplementation(async () => ({
    ok: false,
    error: 'Bitte prüfen Sie die markierten Angaben.',
    fieldErrors: { slot1_starts: [message], subject: ['Bitte geben Sie ein Anliegen an.'] },
  }));
  open();
  addWish();
  addWish();
  await send();
  expect(screen.getAllByText(message).length).toBeGreaterThan(0);
  removeWish(2);
  expect(screen.queryByText(message)).toBeNull();
  expect(screen.getAllByText('Bitte geben Sie ein Anliegen an.').length).toBeGreaterThan(0);
  await send();
  expect(screen.getAllByText(message).length).toBeGreaterThan(0);
});

it('zeigt die Bestätigung nach dem Senden, bis eine neue Anfrage beginnt', async () => {
  h.create.mockResolvedValue({ ok: true, id: 'anfrage-1' });
  open();
  await send();
  expect(document.querySelector('form')).toBeNull();
  expect(within(screen.getByRole('status')).getByText(/Anfrage verschickt/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Anfragen' }));
  expect(screen.queryByText(/Anfrage verschickt/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
  expect(screen.queryByText(/Anfrage verschickt/)).toBeNull();
});
