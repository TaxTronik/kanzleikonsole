// Fachkatalog: PORTAL-INBOX-SUBMISSION-001
// Eine Adresse ohne gültige Kennung endet in „nicht gefunden“, nicht in einer
// Fehlerseite aus der Datenbank.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';

const h = vi.hoisted(() => ({ load: vi.fn() }));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NICHT_GEFUNDEN');
  },
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: object) => unknown) => run({}),
}));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: vi.fn() }));
vi.mock('@/server/actions/staff-action', () => ({
  staffActionGuard: async () => ({ ok: true, ctx: {}, session: {}, tenantId: 't', staffId: 's' }),
}));
vi.mock('@/server/inbox/queries', () => ({ getStaffInboxThreadTx: h.load }));
vi.mock('@/server/inbox/access', () => ({ eligibleInboxStaffIdsTx: vi.fn() }));
vi.mock('@/server/inbox/client-notification', () => ({ retryableInboxClientMailsTx: vi.fn() }));
vi.mock('../controls', () => ({ InboxStaffControls: () => null }));
vi.mock('../attachment-review', () => ({ InboxAttachmentReview: () => null }));
vi.mock('../mail-retry', () => ({ InboxMailRetry: () => null }));

import StaffInboxThreadPage from '../[id]/page';

const THREAD_ID = '6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f';
const open = (id: string) => StaffInboxThreadPage({ params: Promise.resolve({ id }) });

describe('Kanzlei: Verlauf öffnen', () => {
  beforeEach(() => {
    h.load.mockReset().mockResolvedValue(null);
  });

  it.each([`${THREAD_ID})`, 'kein-verlauf'])(
    'meldet %s ohne Abfrage als nicht gefunden',
    async (id) => {
      await anwendungAbgewiesen(() => open(id), /NICHT_GEFUNDEN/);
      expect(h.load).not.toHaveBeenCalled();
    },
  );

  it('fragt eine gültige Kennung ab', async () => {
    await anwendungAbgewiesen(() => open(THREAD_ID), /NICHT_GEFUNDEN/);
    expect(h.load).toHaveBeenCalledWith(expect.anything(), expect.anything(), THREAD_ID);
  });
});
