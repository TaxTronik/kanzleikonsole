// Fachkatalog: GWG-SELF-ONBOARDING-001
// Speichern des Zwischenstands über den Einladungslink. Ob die Einladung offen ist und die
// Revision passt, entscheidet die Datenbank.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { guestDb } from './gast-datenbank';

const m = vi.hoisted(() => ({ ipLimit: vi.fn(), tokenLimit: vi.fn(), logError: vi.fn() }));

vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock('@taxtronik/storage', () => ({ MAX_UPLOAD_BYTES: 25 * 1024 * 1024 }));
vi.mock('@taxtronik/db/tenant-context', () => import('./gast-datenbank'));
vi.mock('@/server/auth/rbac', async () => ({
  ...(await import('@/server/actions/to-action-error')),
}));
vi.mock('@/server/rate-limit', () => ({
  checkRateLimit: m.tokenLimit,
  checkIpOrGlobalLimit: m.ipLimit,
  getClientIp: () => '192.0.2.1',
}));
vi.mock('@/server/logger', () => ({ log: { error: m.logError, warn: vi.fn() } }));

import { GENERIC_TOKEN_ERROR, hashInviteToken } from '@/server/gwg-onboarding/service';
import { saveOnboardingDraftAction } from '../actions';

const TOKEN = 'token-1234567890';
const PAYLOAD = {
  version: 1 as const,
  step: 0,
  reached: 0,
  master: {
    companyName: 'Muster GmbH',
    street: 'Hauptstr. 1',
    postalCode: '36304',
    city: 'Alsfeld',
    countryIso: 'DE',
  },
  owners: [],
  representatives: [],
  extraDocuments: [],
  noRegisterEntry: null,
};
const save = (revision: number, payload: typeof PAYLOAD = PAYLOAD) =>
  saveOnboardingDraftAction({ token: TOKEN, revision, payload });
const UNAVAILABLE = { ok: false, unavailable: true, error: GENERIC_TOKEN_ERROR };

beforeEach(() => {
  vi.clearAllMocks();
  m.ipLimit.mockResolvedValue({ ok: true });
  m.tokenLimit.mockResolvedValue({ ok: true });
  guestDb.reset();
  guestDb.answer('gwg_guest_invite', { inviteId: 'invite-1', tenantId: 'tenant-1' });
  guestDb.answer('gwg_guest_draft_save', (revision: number) => ({
    saved: true,
    revision: revision + 1,
    updatedAt: '2026-10-22T08:00:00.000Z',
    payload: null,
  }));
});

describe('saveOnboardingDraftAction', () => {
  it('speichert auf der übergebenen Revision und nennt nur den Tokenhash', async () => {
    expect(await save(2)).toMatchObject({ ok: true, revision: 3 });
    // Mit Prüfung des gebundenen Stands: Ein veralteter Link speichert nichts mehr.
    expect(guestDb.callsOf('gwg_guest_invite')[0]!.values).toEqual([true]);
    const [saved] = guestDb.callsOf('gwg_guest_draft_save');
    expect(saved).toMatchObject({ hash: hashInviteToken(TOKEN), values: [2, expect.any(String)] });
    expect(JSON.parse(saved!.values[1] as string)).toEqual(PAYLOAD);
  });

  it('gibt für jede nicht offene Einladung dieselbe anonyme Meldung', async () => {
    // Zwischen beiden Schritten geschlossen.
    guestDb.answer('gwg_guest_draft_save', null);
    expect(await save(0)).toEqual(UNAVAILABLE);

    guestDb.answer('gwg_guest_invite', null);
    guestDb.calls = [];
    expect(await save(1)).toEqual(UNAVAILABLE);
    expect(guestDb.names()).toEqual(['gwg_guest_invite']);
    expect(m.logError).not.toHaveBeenCalled();
  });

  it.each(['gwg_guest_invite', 'gwg_guest_draft_save'])(
    'hält Datenbankfehler im Serverlog (%s)',
    async (name) => {
      guestDb.answer(name, () => {
        throw new Error('connection to db-host lost');
      });
      const result = await save(1);
      expect(result).toMatchObject({ ok: false });
      expect(JSON.stringify(result)).not.toMatch(/db-host|unavailable/);
      expect(m.logError).toHaveBeenCalledOnce();
      expect(JSON.stringify(m.logError.mock.calls)).toContain('db-host');
      expect(JSON.stringify(m.logError.mock.calls)).not.toContain(TOKEN);
    },
  );

  it('speichert über der Aufrufgrenze nichts', async () => {
    m.tokenLimit.mockResolvedValue({ ok: false });
    expect(await save(1)).toEqual({
      ok: false,
      error: 'Zu viele Speicherversuche. Bitte kurz warten.',
    });
    expect(guestDb.calls).toEqual([]);
  });

  it('lehnt einen ungültigen Formularstand ohne Datenbankzugriff ab', async () => {
    expect(await save(1, { ...PAYLOAD, step: 9 })).toMatchObject({
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      fieldErrors: { 'payload.step': [expect.any(String)] },
    });
    expect(guestDb.calls).toEqual([]);
  });
});
