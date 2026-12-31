// @vitest-environment jsdom
// Fachkatalog: ACCESS-TENANT-RLS-001
// Ein übernommener Portalprozess schreibt `proposed_slots` frei. Eine solche Anfrage darf den
// Kanzleikalender nicht für alle abbrechen lassen, sonst kann sie auch niemand ablehnen.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('../actions', () => ({
  acceptAppointmentRequestAction: vi.fn(),
  rejectAppointmentRequestAction: vi.fn(),
}));

import { wunschtermine } from '@/lib/wunschtermine';
import { RequestDecision } from '../request-decision';

afterEach(cleanup);

it.each([
  ['Objekt', {}],
  ['leerer Eintrag', [null]],
])('zeigt eine Terminanfrage mit fremder Form der Wunschtermine: %s', (_fall, slots) => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  render(
    <RequestDecision
      currentStaffId="erika"
      staffOptions={[{ id: 'erika', fullName: 'Erika Beispiel' }]}
      request={{
        id: 'anfrage',
        subject: 'Gespräch',
        notes: null,
        createdAt: '2026-12-20T08:00:00.000Z',
        clientName: 'Beispiel GmbH',
        contactName: null,
        preferredStaffId: null,
        slots: wunschtermine(slots),
      }}
    />,
  );
  expect(screen.getByRole('button', { name: 'Ablehnen' })).toHaveProperty('disabled', false);
  expect(screen.getByRole('button', { name: 'Annehmen' })).toHaveProperty('disabled', true);
  expect(screen.getByText('Keine lesbaren Wunschtermine.')).toBeTruthy();
});
