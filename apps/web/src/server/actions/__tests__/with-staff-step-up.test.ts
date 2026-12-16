// Fachkatalog: FIBU-AKTEUR-001
//
// Regressionstest aus 76ca3380 (Vertragsregel FIBU-POST-STEPUP-001 von fibu).
//
// withStaff(fn, { stepUp }) löst die Bestätigung in DERSELBEN Transaktion vor
// `fn` ein. Fehlt sie, läuft `fn` nicht, und das Ergebnis trägt
// errorCode STEP_UP_REQUIRED; ohne Option bleibt withStaff unverändert.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  staffAuth: vi.fn(),
  withTenantContext: vi.fn(),
  requireStepUp: vi.fn(),
  order: [] as string[],
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@taxtronik/db/tenant-context', () => ({ withTenantContext: h.withTenantContext }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: h.staffAuth }));
vi.mock('@/server/auth/rbac', async () => ({
  ...(await import('@/server/actions/to-action-error')),
  isStaffAdmin: () => false,
  hasStaffPermission: () => true,
}));
vi.mock('@/server/settings/modules', () => ({
  assertModuleEnabled: vi.fn(),
  readModules: vi.fn(),
  isModeModuleEnabled: vi.fn(),
  ModuleDisabledError: class extends Error {},
}));
vi.mock('@/server/auth/step-up-grant', async () => {
  const { ActionError } = await import('@/server/actions/action-error');
  return {
    requireStepUp: h.requireStepUp,
    StepUpRequiredError: class extends ActionError {
      constructor() {
        super('Bitte bestätigen.', 'STEP_UP_REQUIRED');
      }
    },
  };
});

import { withStaff } from '../staff-action';
import { StepUpRequiredError } from '@/server/auth/step-up-grant';

const TX = { name: 'tenant-tx' };

beforeEach(() => {
  vi.clearAllMocks();
  h.order = [];
  h.staffAuth.mockResolvedValue({
    user: { tenantId: '11111111-1111-4111-8111-111111111111', staffId: 'staff-1' },
  });
  h.withTenantContext.mockImplementation(async (_ctx, fn: (tx: object) => unknown) => fn(TX));
  h.requireStepUp.mockImplementation(async () => {
    h.order.push('requireStepUp');
    return { id: 'grant-1', method: 'totp' };
  });
});

describe('withStaff mit stepUp', () => {
  it('löst die Bestätigung in derselben Transaktion vor der Änderung ein', async () => {
    const fn = vi.fn(async (tx: object) => {
      h.order.push('fn');
      expect(tx).toBe(TX);
      return { posted: 1 };
    });
    await expect(
      withStaff(fn, { requirePermission: 'FIBU_POST', stepUp: 'FIBU_BATCH_POST' }),
    ).resolves.toEqual({ ok: true, posted: 1 });
    expect(h.order).toEqual(['requireStepUp', 'fn']);
    expect(h.requireStepUp).toHaveBeenCalledWith(
      TX,
      expect.objectContaining({ staffId: 'staff-1' }),
      'FIBU_BATCH_POST',
    );
  });

  it('führt ohne Bestätigung nichts aus und meldet STEP_UP_REQUIRED', async () => {
    h.requireStepUp.mockRejectedValueOnce(new StepUpRequiredError('FIBU_BATCH_POST'));
    const fn = vi.fn();
    await expect(withStaff(fn, { stepUp: 'FIBU_BATCH_POST' })).resolves.toEqual({
      ok: false,
      error: 'Bitte bestätigen.',
      errorCode: 'STEP_UP_REQUIRED',
    });
    expect(fn).not.toHaveBeenCalled();
  });

  it('ändert withStaff ohne Option nicht', async () => {
    await expect(withStaff(async () => ({ done: true }))).resolves.toEqual({
      ok: true,
      done: true,
    });
    expect(h.requireStepUp).not.toHaveBeenCalled();
  });

  it('prüft vor der Bestätigung das Gate (keine Sitzung, keine Einlösung)', async () => {
    h.staffAuth.mockResolvedValueOnce(null);
    await expect(withStaff(vi.fn(), { stepUp: 'FIBU_EXPORT' })).resolves.toEqual({
      ok: false,
      error: 'Nicht eingeloggt.',
    });
    expect(h.requireStepUp).not.toHaveBeenCalled();
  });
});
