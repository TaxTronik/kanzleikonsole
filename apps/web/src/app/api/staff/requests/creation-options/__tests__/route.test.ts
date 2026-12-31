// Vorlagen des Schnelldialogs: nur mit Anmeldung, im Kontext der eigenen Kanzlei, ungecacht.
import { beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ staffAuth: vi.fn(), withTenantContext: vi.fn(), read: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: h.staffAuth }));
vi.mock('@taxtronik/db', () => ({ withTenantContext: h.withTenantContext }));
vi.mock('@/server/request-creation-options', () => ({ readRequestCreationOptionsTx: h.read }));

import { GET } from '../route';

const OPTIONS = {
  requestTemplates: [{ id: 'vorlage-1', name: 'Belege' }],
  requestFormTemplates: [],
  templatesLimited: false,
  formTemplatesLimited: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  h.withTenantContext.mockImplementation(async (_ctx, fn) => fn('tx'));
  h.read.mockResolvedValue(OPTIONS);
});

it('liest ohne Anmeldung nichts', async () => {
  h.staffAuth.mockResolvedValue(null);
  expect((await GET()).status).toBe(401);
  expect(h.withTenantContext).not.toHaveBeenCalled();
});

it('liefert die Vorlagen der eigenen Kanzlei', async () => {
  h.staffAuth.mockResolvedValue({ user: { tenantId: 'tenant-1', staffId: 'staff-1' } });
  const response = await GET();
  await expect(response.json()).resolves.toEqual(OPTIONS);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(h.withTenantContext).toHaveBeenCalledWith(
    { tenantId: 'tenant-1', actorId: 'staff-1', actorType: 'STAFF' },
    expect.any(Function),
  );
  expect(h.read).toHaveBeenCalledWith('tx');
});
