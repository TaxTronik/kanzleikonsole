// @vitest-environment jsdom
// Nachrichten, Planung und Einstellungen senden den angezeigten Mandanten mit; die
// Aktionen gleichen ihn mit der Sitzung ab (profile-switch.test.ts).
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

const h = vi.hoisted(() => ({
  batch: vi.fn(),
  thread: vi.fn(),
  plan: vi.fn(),
  setting: vi.fn(),
  revoke: vi.fn(),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('../inbox/actions', () => ({
  addInboxMessageAction: vi.fn(),
  createInboxThreadAction: h.thread,
  createInboxUploadBatchAction: h.batch,
  discardInboxUploadBatchAction: vi.fn(),
}));
vi.mock('../bwa/plan/actions', () => ({ createPlanAction: h.plan }));
vi.mock('../settings/actions', () => ({
  revokeOwnConsentAction: h.revoke,
  saveNotificationSettingAction: h.setting,
}));
vi.mock('@/components/bwa/plan-wizard', () => ({
  PlanWizard: ({ onCreate }: { onCreate: (input: object) => void }) => (
    <button onClick={() => onCreate({ name: 'Plan' })}>Anlegen</button>
  ),
}));
vi.mock('@/components/accessible-display', () => ({ AccessibleDisplaySettings: () => null }));
vi.mock('@/server/auth/portal', () => ({
  portalAuth: async () => ({
    user: { tenantId: 'tenant', contactId: 'kontakt', clientId: 'mandant-a' },
  }),
}));
vi.mock('@/server/settings/instanz-name', () => ({ readInstanzName: async () => 'Kanzlei' }));
vi.mock('@/server/privacy/consent', () => ({
  countGranted: () => 1,
  countRevocableGranted: () => 1,
  parseConsent: () => ({}),
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({
      clientContact: {
        findUnique: async () => ({
          fullName: 'Anna Muster',
          email: 'anna@example.test',
          notificationsEnabled: true,
          clientId: 'mandant-a',
        }),
      },
      clientConsent: { findFirst: async () => ({ consents: {}, signedByContact: 'kontakt' }) },
    }),
}));

import { ShownClientProvider } from '@/components/shown-client';
import { CreatePlan } from '../bwa/plan/new/create-plan';
import { InboxComposer } from '../inbox/composer';
import PortalSettingsPage from '../settings/page';

const show = (page: ReactNode) =>
  render(
    <ShownClientProvider clientId="mandant-a" contactId="kontakt">
      {page}
    </ShownClientProvider>,
  );
const shown = (data: unknown) => (data as FormData).get('shownClientId');

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());

it('Nachricht mit Anlage: Uploadentwurf und Anliegen', async () => {
  h.batch.mockResolvedValue({ ok: true, batchId: 'entwurf-1' });
  h.thread.mockResolvedValue({ ok: false, error: 'Bitte später erneut versuchen.' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({})),
  );
  show(<InboxComposer mode={{ kind: 'new' }} />);
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Anlagen (optional)'), {
      target: { files: [new File(['x'], 'beleg.pdf', { type: 'application/pdf' })] },
    });
  });
  await act(async () => {
    fireEvent.submit(document.querySelector('form')!);
  });
  expect(shown(h.batch.mock.calls[0]![0])).toBe('mandant-a');
  expect(shown(h.thread.mock.calls[0]![0])).toBe('mandant-a');
});

it('Planung', () => {
  show(<CreatePlan bases={[]} defaultYear={2027} />);
  fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }));
  expect(h.plan).toHaveBeenCalledWith('mandant-a', { name: 'Plan' });
});

it('Benachrichtigungen und Widerruf', async () => {
  for (const action of [h.setting, h.revoke]) action.mockResolvedValue({ ok: true });
  show(await PortalSettingsPage());
  for (const [button, action] of [
    ['Speichern', h.setting],
    ['Widerrufbare Auswahl zurückziehen', h.revoke],
  ] as const) {
    await act(async () => {
      fireEvent.submit(screen.getByRole('button', { name: button }).closest('form')!);
    });
    expect(shown(action.mock.calls[0]![1])).toBe('mandant-a');
    expect((action.mock.calls[0]![1] as FormData).get('shownContactId')).toBe('kontakt');
  }
});
