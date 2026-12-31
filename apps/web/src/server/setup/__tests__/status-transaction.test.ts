// P-06: Die Setup-Checkliste (Admin-Übersicht, Dashboard für Admins) liest ihren
// IST-Zustand in EINER Transaktion statt in sieben parallelen.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TenantContext } from '@taxtronik/db';

const m = vi.hoisted(() => ({
  withTenantContext: vi.fn(),
  settings: new Map<string, unknown>(),
  settingRead: vi.fn(),
  contactCount: vi.fn(),
  clientCount: vi.fn(),
}));

vi.mock('@taxtronik/db', () => ({ withTenantContext: m.withTenantContext }));
vi.mock('@taxtronik/db/tenant-context', () => ({ withTenantContext: m.withTenantContext }));

import { getSetupStatus, getVisibleSetupStatus } from '../status';
import { SETUP_DISMISSED_SETTING_KEY } from '../constants';
import { invalidateBrandingCache } from '@/server/settings/layout-settings';

const CTX: TenantContext = { tenantId: 'tenant-a', actorId: 'staff-a', actorType: 'STAFF' };

const tx = {
  tenantSetting: {
    findUnique: async ({ where }: { where: { tenantId_key: { key: string } } }) => {
      const key = where.tenantId_key.key;
      m.settingRead(key);
      return m.settings.has(key) ? { value: m.settings.get(key) } : null;
    },
    findMany: async ({ where }: { where: { key: { in: string[] } } }) => {
      m.settingRead(...where.key.in);
      return where.key.in
        .filter((key) => m.settings.has(key))
        .map((key) => ({ key, value: m.settings.get(key) }));
    },
  },
  tenant: { findUnique: async () => ({ name: 'Kanzlei Beispiel' }) },
  clientContact: { count: m.contactCount },
  client: { count: m.clientCount },
};

beforeEach(() => {
  vi.clearAllMocks();
  invalidateBrandingCache();
  m.withTenantContext.mockImplementation(async (_ctx: TenantContext, fn: (t: object) => unknown) =>
    fn(tx),
  );
  m.contactCount.mockResolvedValue(2);
  m.clientCount.mockResolvedValue(1);
  m.settings = new Map<string, unknown>([
    ['branding', { displayName: 'Kanzlei Beispiel', logoDataUrl: 'data:image/png;base64,AA==' }],
    ['tax_region', { region: 'HE' }],
    [
      'invoicing.seller',
      {
        street: 'Musterstraße 1',
        postalCode: '36304',
        city: 'Alsfeld',
        email: 'kanzlei@example.test',
        phone: '+49 6631 1',
        vatId: 'DE123456789',
      },
    ],
    ['mail.smtp', { host: 'smtp.example.test', from: 'kanzlei@example.test' }],
    [
      'privacy.notice',
      {
        responsibleBody: 'Kanzlei Beispiel',
        supervisoryAuthority: 'HBDI',
        privacyContact: 'datenschutz@example.test',
      },
    ],
    ['legal', { privacyUrl: 'https://example.test/datenschutz' }],
    ['modules', { forms: true }],
  ]);
});

describe('getSetupStatus', () => {
  it('öffnet genau eine Transaktion und wertet alle Punkte darin aus', async () => {
    const status = await getSetupStatus(CTX);

    expect(m.withTenantContext).toHaveBeenCalledTimes(1);
    expect(m.withTenantContext).toHaveBeenCalledWith(CTX, expect.any(Function));
    expect(status.allDone).toBe(true);
    expect(status.doneCount).toBe(status.totalCount);
    expect(status.dismissed).toBe(false);
    // Ausgeblendet?, die übrigen Einstellungen zusammen, Branding (sonst aus dem Cache).
    expect(m.settingRead.mock.calls).toEqual([
      [SETUP_DISMISSED_SETTING_KEY],
      ['invoicing.seller', 'tax_region', 'mail.smtp', 'privacy.notice', 'legal', 'modules'],
      ['branding'],
    ]);
  });

  it('meldet fehlende Punkte wie zuvor (Branding ohne Logo, ohne Modul-Entscheidung)', async () => {
    m.settings.set('branding', { displayName: 'Kanzlei Beispiel' });
    m.settings.delete('modules');
    m.settings.set(SETUP_DISMISSED_SETTING_KEY, { dismissed: true });

    const status = await getSetupStatus(CTX);

    expect(status.items.filter((item) => !item.done).map((item) => item.key)).toEqual([
      'branding',
      'modules',
    ]);
    expect(status.dismissed).toBe(true);
    expect(m.withTenantContext).toHaveBeenCalledTimes(1);
  });
});

describe('getVisibleSetupStatus', () => {
  it('fragt bei ausgeblendeter Checkliste nur diese Einstellung ab', async () => {
    m.settings.delete('modules');
    m.settings.set(SETUP_DISMISSED_SETTING_KEY, { dismissed: true });

    expect(await getVisibleSetupStatus(CTX)).toBeNull();
    expect(m.settingRead.mock.calls).toEqual([[SETUP_DISMISSED_SETTING_KEY]]);
    expect(m.contactCount).not.toHaveBeenCalled();
    expect(m.clientCount).not.toHaveBeenCalled();
    expect(m.withTenantContext).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, { dismissed: false }, { dismissed: 'true' }])(
    'liefert bei Einstellung %j dasselbe wie die Administration',
    async (value) => {
      m.settings.delete('modules');
      if (value) m.settings.set(SETUP_DISMISSED_SETTING_KEY, value);

      const status = await getVisibleSetupStatus(CTX);
      expect(status).toEqual(await getSetupStatus(CTX));
      expect(status).toMatchObject({ allDone: false, dismissed: false });
    },
  );
});
