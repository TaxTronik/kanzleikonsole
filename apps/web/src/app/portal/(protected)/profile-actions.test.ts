import { beforeEach, describe, expect, it, vi } from 'vitest';
// Fachkatalog: ACCESS-TENANT-RLS-001. Welche Wechsel gelten und dass die Sitzung danach dem anderen
// Profil gehört, belegt portal-profiles-db.test.ts.

const m = vi.hoisted(() => ({
  portalAuth: vi.fn(),
  wechseln: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`REDIRECT:${path}`);
  }),
}));

vi.mock('next/navigation', () => ({ redirect: m.redirect }));
vi.mock('next/cache', () => ({ revalidatePath: m.revalidatePath }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: m.portalAuth }));
vi.mock('@/server/auth/login-path', () => ({ loginPath: async () => '/portal/login' }));
vi.mock('@/server/auth/portal-profiles', () => ({ switchPortalProfile: m.wechseln }));

import { switchPortalProfileAction } from './profile-actions';

const CURRENT_ID = '11111111-1111-4111-8111-111111111111';
const TARGET_ID = '22222222-2222-4222-8222-222222222222';

describe('Portal-Profilwechsel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.portalAuth.mockResolvedValue({ user: { tenantId: 'tenant-1', contactId: CURRENT_ID } });
    m.wechseln.mockResolvedValue(true);
  });
  const waehle = (contactId: string, returnTo?: string) => {
    const data = new FormData();
    data.set('contactId', contactId);
    if (returnTo) data.set('returnTo', returnTo);
    return switchPortalProfileAction(data);
  };

  it('wechselt für den angemeldeten Kontakt und kehrt zur Seite zurück', async () => {
    await expect(waehle(TARGET_ID, '/portal/requests')).rejects.toThrow(
      'REDIRECT:/portal/requests',
    );
    expect(m.wechseln).toHaveBeenCalledExactlyOnceWith(
      { tenantId: 'tenant-1', contactId: CURRENT_ID },
      TARGET_ID,
    );
    expect(m.revalidatePath).toHaveBeenCalledWith('/portal', 'layout');
  });

  // Tab 2 hat schon gewechselt, Tab 1 zeigt noch das frühere Profil und wählt dasselbe Ziel.
  it('laedt bei schon aktivem Zielprofil Name und Navigation neu', async () => {
    await expect(waehle(CURRENT_ID, '/portal/requests')).rejects.toThrow(
      'REDIRECT:/portal/requests',
    );
    expect(m.revalidatePath).toHaveBeenCalledWith('/portal', 'layout');
    expect(m.wechseln).not.toHaveBeenCalled();
  });

  it('führt ohne Wechsel auf die Übersicht statt auf die Seite des anderen Profils', async () => {
    m.wechseln.mockResolvedValue(false);
    await expect(waehle(TARGET_ID, '/portal/requests')).rejects.toThrow(
      'REDIRECT:/portal/dashboard',
    );
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });

  it('verlangt eine Anmeldung', async () => {
    m.portalAuth.mockResolvedValue(null);
    await expect(waehle(TARGET_ID)).rejects.toThrow('REDIRECT:/portal/login');
    expect(m.wechseln).not.toHaveBeenCalled();
  });
});
