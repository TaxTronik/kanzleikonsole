// @vitest-environment jsdom
// Fachkatalog: GWG-SELF-ONBOARDING-001
//
// Beide Einladungsformulare lassen Eingaben durch, die erst der Server ablehnt. Dann müssen
// der Grund am Feld und die ausgebliebene Einladung zu lesen sein.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { INVITEE_FIELDS, inviteInputError } from '@/server/gwg-onboarding/invitee';
import { parseActionInput, parseFormData } from '@/server/actions/form-data';

const h = vi.hoisted(() => ({
  sendInvite: vi.fn(),
  cancelInvite: vi.fn(),
  sendOnboarding: vi.fn(),
}));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('../invite-actions', () => ({
  sendInviteAction: h.sendInvite,
  cancelInviteAction: h.cancelInvite,
}));
vi.mock('@/components/ui/modal', async (original) => ({
  ...(await original<typeof import('@/components/ui/modal')>()),
  confirmDialog: async () => true,
}));
vi.mock('../../../onboarding/[id]/actions', () => ({
  onboardingSendGwgAction: h.sendOnboarding,
  onboardingCaptureGwgInOfficeAction: vi.fn(),
}));

import { GwgInviteForm } from '../../../onboarding/[id]/gwg-step-forms';
import { InviteSection } from '../invite-section';

const EMPFAENGER = z.object(INVITEE_FIELDS);
const NICHT_VERSENDET = /Es wurde keine Einladung versendet\./;
const NAME = 'Bitte einen Namen mit mindestens 2 Zeichen angeben.';
const EMAIL = 'Bitte eine gültige E-Mail-Adresse angeben.';

beforeEach(() => {
  h.sendInvite.mockImplementation(async (input: object) => {
    const parsed = parseActionInput(EMPFAENGER, input, inviteInputError);
    return parsed.ok ? { ok: true, link: 'https://example.test/einladung' } : parsed;
  });
  h.sendOnboarding.mockImplementation(async (_previous: unknown, formData: FormData) => {
    const parsed = parseFormData(EMPFAENGER, formData, { errorMessage: inviteInputError });
    return parsed.ok ? { ok: true } : parsed;
  });
});

const feld = (name: RegExp) => screen.getByLabelText<HTMLInputElement>(name);
/** Meldung, auf die das Feld für Vorlesehilfen verweist. */
const meldungAm = (input: HTMLInputElement) =>
  document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent;

describe.each([
  [
    'GwG-Seite',
    () => {
      render(
        <InviteSection
          clientId="m"
          clientName="Muster GmbH"
          contacts={[]}
          latestInviteId={null}
          invites={[]}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: '+ Einladung senden' }));
    },
    () => fireEvent.click(screen.getByRole('button', { name: 'Einladung versenden' })),
  ],
  [
    'Mandatsanlage',
    () =>
      void render(
        <GwgInviteForm id="invite" clientId="m" latestInviteId="" defaultName="" defaultEmail="" />,
      ),
    () => fireEvent.submit(document.querySelector('form#invite')!),
  ],
])('Einladung zur Selbstauskunft (%s)', (_ort, oeffnen, senden) => {
  const absenden = (name: string, email: string) =>
    act(async () => {
      fireEvent.change(feld(/^Name/), { target: { value: name } });
      fireEvent.change(feld(/^E-Mail/), { target: { value: email } });
      senden();
    });

  it('nennt den Grund am Feld und dass nichts versendet wurde', async () => {
    oeffnen();
    await absenden('A', 'a@b');
    expect(screen.getByRole('alert').textContent).toMatch(NICHT_VERSENDET);
    expect(meldungAm(feld(/^Name/))).toBe(NAME);
    expect(meldungAm(feld(/^E-Mail/))).toBe(EMAIL);
    expect(feld(/^Name/).getAttribute('aria-invalid')).toBe('true');

    // Berichtigt bleibt nur die Meldung am noch falschen Feld.
    await absenden('Anna Muster', 'a@b');
    expect(meldungAm(feld(/^Name/))).toBeUndefined();
    expect(meldungAm(feld(/^E-Mail/))).toBe(EMAIL);
    await absenden('Anna Muster', 'anna@example.test');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(meldungAm(feld(/^E-Mail/))).toBeUndefined();
  });

  it('nennt ihn auch bei leeren Feldern', async () => {
    oeffnen();
    await absenden('', '');
    expect(screen.getByRole('alert').textContent).toMatch(NICHT_VERSENDET);
    expect([meldungAm(feld(/^Name/)), meldungAm(feld(/^E-Mail/))]).toEqual([NAME, EMAIL]);
  });
});

it('behauptet ohne Eingabefehler nichts über den Versand, was der Server nicht sagt', async () => {
  h.sendOnboarding.mockResolvedValue({ ok: false, error: 'Der Server hat nicht geantwortet.' });
  render(
    <GwgInviteForm id="invite" clientId="m" latestInviteId="" defaultName="" defaultEmail="" />,
  );
  await act(async () => void fireEvent.submit(document.querySelector('form#invite')!));
  expect(screen.getByRole('alert').textContent).toMatch(/Der Server hat nicht geantwortet\.$/);
  expect(screen.queryByText(NICHT_VERSENDET)).toBeNull();
});

const einladung = (id: string, inviteName: string, status = 'PENDING') => ({
  id,
  inviteName,
  inviteEmail: 'anna@example.test',
  status,
  createdAt: '2026-12-23T08:00:00.000Z',
  expiresAt: '2027-01-06T08:00:00.000Z',
  submittedAt: null,
});
const klick = (name: string, stelle = 0) =>
  act(async () => void fireEvent.click(screen.getAllByRole('button', { name })[stelle]!));
const link = () => screen.queryByLabelText<HTMLInputElement>('Einladungslink')?.value;

it('zeigt beim Senden und Zurückziehen nur die letzte Abweisung und keinen ungültigen Link', async () => {
  render(
    <InviteSection
      clientId="m"
      clientName="Muster GmbH"
      contacts={[{ fullName: 'Anna Muster', email: 'anna@example.test' }]}
      latestInviteId="alt"
      invites={[einladung('alt', 'Anna Muster'), einladung('neu', 'Anna Beispiel')]}
    />,
  );
  const meldungen = () => screen.queryAllByRole('alert').map((alert) => alert.textContent);
  await klick('+ Einladung senden');

  h.cancelInvite.mockResolvedValueOnce({ ok: false, error: 'Bereits abgeschickt.' });
  await klick('Zurückziehen');
  expect(meldungen()).toEqual(['Bereits abgeschickt.']);
  h.sendInvite.mockResolvedValueOnce({ ok: false, error: 'Der Versand ist gesperrt.' });
  await klick('Einladung versenden');
  expect(meldungen()).toEqual(['Der Versand ist gesperrt.']);
  h.cancelInvite.mockResolvedValue({ ok: true });
  await klick('Zurückziehen');
  expect(meldungen()).toEqual([]);

  const neu = 'https://example.test/einladung?token=neu';
  h.sendInvite.mockResolvedValueOnce({ ok: true, link: neu, inviteId: 'neu' });
  await klick('Einladung versenden');
  expect(link()).toBe(neu);
  // Die ältere Einladung steht noch da, bis die Seite neu lädt; der neue Link gilt weiter.
  await klick('Zurückziehen');
  expect(link()).toBe(neu);
  h.cancelInvite.mockResolvedValueOnce({ ok: false, error: 'Bereits abgeschickt.' });
  await klick('Zurückziehen', 1);
  expect(link()).toBe(neu);
  await klick('Zurückziehen', 1);
  expect(link()).toBeUndefined();
});

// Auch andere Personen und die eigene Einreichung zur Freigabe ziehen Einladungen zurück.
it.each([
  ['zurückgezogen', [einladung('neu', 'Anna Muster', 'CANCELLED')]],
  ['abgeschickt', [einladung('neu', 'Anna Muster', 'SUBMITTED')]],
  ['mit ihrer Prüfung vernichtet', []],
])('blendet den Link aus, sobald die Einladung %s ist', async (_fall, danach) => {
  const neu = 'https://example.test/einladung?token=neu';
  h.sendInvite.mockResolvedValueOnce({ ok: true, link: neu, inviteId: 'neu' });
  const bereich = (invites: ReturnType<typeof einladung>[]) => (
    <InviteSection
      clientId="m"
      clientName="Muster GmbH"
      contacts={[{ fullName: 'Anna Muster', email: 'anna@example.test' }]}
      latestInviteId={null}
      invites={invites}
    />
  );
  const { rerender } = render(bereich([]));
  await klick('+ Einladung senden');
  await klick('Einladung versenden');
  // Die Seite nennt die neue Einladung noch nicht.
  expect(link()).toBe(neu);
  for (const status of ['PENDING', 'STARTED']) {
    rerender(bereich([einladung('neu', 'Anna Muster', status)]));
    expect(link()).toBe(neu);
  }
  rerender(bereich(danach));
  expect(link()).toBeUndefined();
});
