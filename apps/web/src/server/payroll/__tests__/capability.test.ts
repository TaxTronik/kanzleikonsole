// Fachkatalog: PAYROLL-INTAKE-001
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  withContext: vi.fn(),
  query: vi.fn(),
  execute: vi.fn(),
  get: vi.fn(),
  set: vi.fn(),
  delete: vi.fn(),
  rate: vi.fn(),
  entryRate: vi.fn(),
}));
vi.mock('@taxtronik/db/tenant-context', () => ({ withEmptyContext: mocks.withContext }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: mocks.get, set: mocks.set, delete: mocks.delete }),
  headers: async () => new Headers(),
}));
vi.mock('@/server/rate-limit', () => ({
  getClientIp: () => null,
  checkRateLimit: mocks.rate,
  checkIpOrGlobalLimit: mocks.entryRate,
}));
import { hashToken } from '@/server/auth/token-hash';
import {
  PAYROLL_COOKIE,
  guardPayrollEmployee,
  guardPayrollEmployeeEntry,
  guardPayrollEmployeeLogout,
} from '../capability';
const token = 'ab'.repeat(32);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.withContext.mockImplementation(async (fn) =>
    fn({ $queryRaw: mocks.query, $executeRaw: mocks.execute }),
  );
  mocks.rate.mockResolvedValue({ ok: true });
  mocks.entryRate.mockResolvedValue({ ok: true });
  mocks.get.mockReturnValue({ value: token });
});
afterEach(() => vi.unstubAllEnvs());
describe('PAYROLL-INTAKE-001 canonical narrow employee guards', () => {
  it('gilt nur im Portalprozess: die Kanzlei liest weder Cookie noch Einladung', async () => {
    vi.stubEnv('TAXTRONIK_PROZESS', 'kanzlei');
    await expect(guardPayrollEmployeeEntry(token)).rejects.toThrow('läuft hier nicht');
    await expect(guardPayrollEmployee(new FormData())).rejects.toThrow('Zugang abgelaufen');
    await expect(guardPayrollEmployeeLogout()).rejects.toThrow('läuft hier nicht');
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.withContext).not.toHaveBeenCalled();
  });
  it('rejects malformed or rate-limited invitations before database or cookie writes', async () => {
    expect(await guardPayrollEmployeeEntry('not-an-invite')).toBe(false);
    mocks.entryRate.mockResolvedValue({ ok: false });
    expect(await guardPayrollEmployeeEntry(token)).toBe(false);
    expect(mocks.withContext).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
  });
  it('creates only the separate scoped cookie after a successful one-time exchange in an empty context', async () => {
    const expires = new Date('2026-08-31T20:00:00Z');
    mocks.query.mockResolvedValue([{ expiry: expires }]);
    expect(await guardPayrollEmployeeEntry(token)).toBe(true);
    expect(mocks.withContext).toHaveBeenCalledTimes(1);
    const call = mocks.query.mock.calls[0]!;
    expect(call[1]).toBe(hashToken(token));
    expect(call[1]).not.toBe(token);
    expect(mocks.set).toHaveBeenCalledWith(
      PAYROLL_COOKIE,
      expect.stringMatching(/^[a-f0-9]{64}$/),
      expect.objectContaining({
        path: '/payroll/employee',
        sameSite: 'strict',
        httpOnly: true,
        expires,
      }),
    );
  });
  it('does not accept a syntactically valid cookie after the live database scope was revoked', async () => {
    mocks.query.mockResolvedValue([{ data: null }]);
    await expect(guardPayrollEmployee(new FormData())).rejects.toThrow('widerrufen');
    expect(mocks.withContext).toHaveBeenCalledTimes(1);
  });
  it('nimmt nur Formulare des Vorgangs an, zu dem die Sitzung gehört', async () => {
    const item = { id: '11111111-1111-4111-8111-111111111111' };
    mocks.query.mockResolvedValue([{ data: item }]);
    const data = new FormData();
    await expect(guardPayrollEmployee(data)).rejects.toThrow('anderer Personalfragebogen');
    data.set('id', '22222222-2222-4222-8222-222222222222');
    await expect(guardPayrollEmployee(data)).rejects.toThrow('anderer Personalfragebogen');
    data.set('id', item.id);
    await expect(guardPayrollEmployee(data)).resolves.toEqual({ hash: hashToken(token), item });
  });
  it('logs out using a void-safe narrow RPC and removes only the employee cookie', async () => {
    await guardPayrollEmployeeLogout();
    expect(mocks.execute).toHaveBeenCalled();
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.execute.mock.calls[0]![1]).toBe(hashToken(token));
    expect(mocks.delete).toHaveBeenCalledWith({ name: PAYROLL_COOKIE, path: '/payroll/employee' });
  });
});
