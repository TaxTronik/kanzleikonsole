// Vollprüfung 2026-12-21 (H10): Zahlen eigener Mandantenfelder liest der Server
// in deutscher Schreibweise; Unlesbares wurde bisher still als leer gespeichert.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ tx: null as unknown, audit: vi.fn() }));
vi.mock('@/server/auth/rbac', () => ({ assertClientAccessTx: vi.fn() }));
vi.mock('@/server/actions/audit', () => ({ audit: h.audit }));
vi.mock('@/server/actions/staff-action', async () => {
  const { ActionError } = await import('@/server/actions/action-error');
  return {
    ActionError,
    withStaff: async (fn: (tx: unknown, g: unknown) => Promise<void>) => {
      try {
        await fn(h.tx, { tenantId: 'tenant', staffId: 'staff', session: {}, ctx: {} });
        return { ok: true };
      } catch (error) {
        if (error instanceof ActionError) return { ok: false, error: error.message };
        throw error;
      }
    },
  };
});

import { saveCustomFieldValuesAction } from '../actions';

const CLIENT = '11111111-1111-4111-8111-111111111111';
const upsert = vi.fn();

function definition(type: string) {
  return { id: 'feld', key: 'umsatz', label: 'Umsatz Vorjahr', type, appliesTo: [], options: null };
}

beforeEach(() => {
  vi.clearAllMocks();
});

const speichere = (type: string, wert: unknown) => {
  h.tx = {
    $queryRaw: async () => [],
    client: { findUnique: async () => ({ kind: 'JURPERS' }) },
    clientCustomFieldDef: { findMany: async () => [definition(type)] },
    clientCustomFieldValue: { findMany: async () => [], upsert },
  };
  return saveCustomFieldValuesAction({ clientId: CLIENT, values: { feld: wert }, loaded: {} });
};
const gespeichert = () => upsert.mock.calls.map(([arg]) => arg.create.value);

describe('saveCustomFieldValuesAction: Zahl und Geldbetrag', () => {
  it.each([
    ['MONEY', '1.500', 1500],
    ['MONEY', '2.500,00', 2500],
    ['NUMBER', '1.500', 1500],
    ['NUMBER', '12,345', 12.345],
    ['MONEY', 12.5, 12.5],
    ['MONEY', '', null],
    ['NUMBER', null, null],
  ])('%s „%s“ → %s', async (type, eingabe, wert) => {
    await expect(speichere(type, eingabe)).resolves.toEqual({ ok: true });
    expect(gespeichert()).toEqual([wert]);
  });

  it.each([
    ['MONEY', '1,234.56'],
    ['MONEY', '12,345'],
    ['NUMBER', 'viel'],
    ['MONEY', true],
  ])('%s „%s“ wird mit dem Feldnamen abgewiesen, nicht geleert', async (type, eingabe) => {
    await expect(speichere(type, eingabe)).resolves.toEqual({
      ok: false,
      error: expect.stringMatching(/^Umsatz Vorjahr/),
    });
    expect(upsert).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });
});
