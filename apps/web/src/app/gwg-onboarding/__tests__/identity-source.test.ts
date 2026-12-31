// Fachkatalog: GWG-SELF-ONBOARDING-001, GWG-IDENTIFICATION-EVIDENCE-001
// Welche Datei zum Formular gehört und das Protokoll dazu prüft `gwg-gast-dateien.test.ts`.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { guestDb } from './gast-datenbank';

const m = vi.hoisted(() => ({
  ipLimit: vi.fn(),
  tokenLimit: vi.fn(),
  readBytes: vi.fn(),
  logError: vi.fn(),
}));
vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock('@taxtronik/storage', () => ({ MAX_UPLOAD_BYTES: 25 * 1024 * 1024 }));
vi.mock('@taxtronik/db/tenant-context', () => import('./gast-datenbank'));
vi.mock('@/server/auth/rbac', async () => ({
  // F-03: echtes Fehler-Mapping statt Nachbau (toActionError, Fehlerklassen).
  ...(await import('@/server/actions/to-action-error')),
}));
vi.mock('@/server/rate-limit', () => ({
  checkRateLimit: m.tokenLimit,
  checkIpOrGlobalLimit: m.ipLimit,
  getClientIp: vi.fn(() => '192.0.2.1'),
}));
vi.mock('@/server/gwg/identity-source', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/gwg/identity-source')>()),
  readIdentitySourceBytes: m.readBytes,
}));
vi.mock('@/server/logger', () => ({ log: { error: m.logError, warn: vi.fn() } }));

import { loadOnboardingIdentitySourceAction } from '../actions';
import { GENERIC_TOKEN_ERROR, hashInviteToken } from '@/server/gwg-onboarding/service';
import { IdentitySourceStorageError } from '@/server/gwg/identity-source';

const DOCUMENT_ID = '11111111-1111-4111-8111-111111111111';
const TOKEN = 'valid-secret-invitation-token';
const input = { token: TOKEN, documentId: DOCUMENT_ID };
const unavailable = {
  ok: false,
  error:
    'Die Datei ist nicht verfügbar. Bitte manuell weiterarbeiten oder die Einladung neu laden.',
};
const source = {
  documentId: DOCUMENT_ID,
  title: 'Ausweis',
  mimeType: 'image/png',
  versionId: 'current-version',
  bucket: 'gwg',
  key: 'datei',
  storageVersionId: 'fassung',
  sha256: '07'.repeat(32),
  sizeBytes: '8',
  pdfPageCount: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  m.ipLimit.mockResolvedValue({ ok: true });
  m.tokenLimit.mockResolvedValue({ ok: true });
  m.readBytes.mockResolvedValue(Buffer.from('original'));
  guestDb.reset();
  guestDb.answer('gwg_guest_invite', {
    inviteId: 'invite-1',
    tenantId: 'tenant-1',
    pendingDocumentIds: [],
  });
  guestDb.answer('gwg_guest_identity_source', source);
});

describe('GWG-SELF-ONBOARDING-001 / GWG-IDENTIFICATION-EVIDENCE-001: token-bound source access', () => {
  it('asks the database for this one document under the token and requests the audit entry', async () => {
    expect(await loadOnboardingIdentitySourceAction(input)).toEqual({
      ok: true,
      base64: Buffer.from('original').toString('base64'),
      mimeType: 'image/png',
      versionId: 'current-version',
    });
    expect(guestDb.calls).toEqual([
      { hash: hashInviteToken(TOKEN), transaction: 1, name: 'gwg_guest_invite', values: [false] },
      {
        hash: hashInviteToken(TOKEN),
        transaction: 1,
        name: 'gwg_guest_identity_source',
        values: [DOCUMENT_ID, true],
      },
    ]);
    expect(m.readBytes).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        version: expect.objectContaining({
          storageBucket: 'gwg',
          storageVersionId: 'fassung',
          sha256: Buffer.alloc(32, 7),
          sizeBytes: 8n,
        }),
      }),
    );
  });

  it('rejects a closed invite before asking for a source and does not log it as an error', async () => {
    guestDb.answer('gwg_guest_invite', null);
    expect(await loadOnboardingIdentitySourceAction(input)).toEqual(unavailable);
    expect(guestDb.names()).toEqual(['gwg_guest_invite']);
    expect(m.readBytes).not.toHaveBeenCalled();
    expect(m.logError).not.toHaveBeenCalled();
  });

  it('says that the virus scan is still running before asking for a source', async () => {
    guestDb.answer('gwg_guest_invite', { inviteId: 'invite-1', pendingDocumentIds: [DOCUMENT_ID] });
    expect(await loadOnboardingIdentitySourceAction(input)).toEqual({
      ok: false,
      error: expect.stringMatching(/^Die Virenprüfung einer Datei läuft noch/),
    });
    expect(guestDb.names()).toEqual(['gwg_guest_invite']);
    expect(m.readBytes).not.toHaveBeenCalled();
  });

  it('does not reveal why the database releases no source', async () => {
    guestDb.answer('gwg_guest_identity_source', null);
    expect(await loadOnboardingIdentitySourceAction(input)).toEqual({
      ok: false,
      error: GENERIC_TOKEN_ERROR,
    });
    expect(m.readBytes).not.toHaveBeenCalled();
  });

  // Der Abruf wird wie im Kanzleibereich mit der Freigabe der Quelle
  // protokolliert; die Datei wird erst nach der Transaktion gelesen.
  it('reads no file unless the transaction with permission and audit is committed', async () => {
    guestDb.loseCommitOf(1);
    expect(await loadOnboardingIdentitySourceAction(input)).toEqual(unavailable);
    expect(guestDb.names()).toContain('gwg_guest_identity_source');
    expect(m.readBytes).not.toHaveBeenCalled();
  });

  it.each(['lookup', 'bytes'])('hides raw %s errors', async (failure) => {
    const raw = new Error('database password / internal hostname');
    if (failure === 'lookup')
      guestDb.answer('gwg_guest_invite', () => {
        throw raw;
      });
    else m.readBytes.mockRejectedValue(raw);
    expect(await loadOnboardingIdentitySourceAction(input)).toEqual(unavailable);
    // F-05: the raw cause stays in the server log only.
    expect(m.logError).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'loadIdentitySource', err: raw.message }),
      'gwg-onboarding: Ausweisquelle nicht geladen',
    );
    expect(JSON.stringify(m.logError.mock.calls)).not.toContain(TOKEN);
  });

  it('F-05 reports an unreadable object store as temporary, not as unavailable evidence', async () => {
    m.readBytes.mockRejectedValue(
      new IdentitySourceStorageError(new Error('connect ETIMEDOUT seaweedfs:8333')),
    );
    expect(await loadOnboardingIdentitySourceAction(input)).toEqual({
      ok: false,
      error:
        'Die Ausweisdatei kann gerade nicht geladen werden. Bitte versuchen Sie es in einigen Minuten erneut.',
    });
    expect(m.logError).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'loadIdentitySource',
        cause: 'connect ETIMEDOUT seaweedfs:8333',
      }),
      'gwg-onboarding: Ausweisdatei im Dokumentenspeicher nicht lesbar',
    );
  });

  it.each(['ip', 'token'])(
    'rate-limits %s requests before token lookup and storage access',
    async (limiter) => {
      (limiter === 'ip' ? m.ipLimit : m.tokenLimit).mockResolvedValue({ ok: false });
      expect(await loadOnboardingIdentitySourceAction(input)).toEqual({
        ok: false,
        error: 'Zu viele Abrufe. Bitte später erneut versuchen.',
      });
      expect(guestDb.calls).toEqual([]);
      expect(m.readBytes).not.toHaveBeenCalled();
      if (limiter === 'ip') expect(m.tokenLimit).not.toHaveBeenCalled();
      else
        expect(m.tokenLimit).toHaveBeenCalledWith(
          `gwg-source-token:${hashInviteToken(TOKEN).slice(0, 16)}`,
          { max: 60, windowSec: 600 },
        );
    },
  );

  it('rejects malformed IDs/tokens before any rate or source IO', async () => {
    expect(
      await loadOnboardingIdentitySourceAction({ token: 'short', documentId: DOCUMENT_ID }),
    ).toEqual({ ok: false, error: GENERIC_TOKEN_ERROR });
    expect(
      await loadOnboardingIdentitySourceAction({ ...input, documentId: 'other-client/document' }),
    ).toEqual({ ok: false, error: GENERIC_TOKEN_ERROR });
    expect(m.ipLimit).not.toHaveBeenCalled();
    expect(guestDb.calls).toEqual([]);
  });
});
