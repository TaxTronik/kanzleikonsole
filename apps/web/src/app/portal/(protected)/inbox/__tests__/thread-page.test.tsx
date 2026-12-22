// Fachkatalog: PORTAL-INBOX-SUBMISSION-001
// Eine Adresse ohne gültige Kennung (abgeschnitten, angehängtes Satzzeichen)
// endet in „nicht gefunden“, nicht in einer Fehlerseite aus der Datenbank.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';

const h = vi.hoisted(() => ({ load: vi.fn() }));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NICHT_GEFUNDEN');
  },
  redirect: vi.fn(),
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: object) => unknown) => run({}),
}));
vi.mock('@/server/auth/portal', () => ({
  portalAuth: async () => ({ user: { tenantId: 't', clientId: 'c', contactId: 'k' } }),
}));
vi.mock('@/server/settings/portal-features', () => ({
  readPortalFeatures: async () => ({ clientInbox: true }),
}));
vi.mock('@/server/inbox/queries', () => ({ getPortalInboxThreadTx: h.load }));
vi.mock('../composer', () => ({ InboxComposer: () => null }));
vi.mock('../mark-read', () => ({ MarkInboxThreadRead: () => null }));

import PortalInboxThreadPage from '../[id]/page';

const THREAD_ID = '6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f';
const open = (id: string) => PortalInboxThreadPage({ params: Promise.resolve({ id }) });

describe('Portal: Verlauf öffnen', () => {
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
