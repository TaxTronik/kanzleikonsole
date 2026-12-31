// Fachkatalog: GWG-SELF-ONBOARDING-001, DOC-UPLOAD-JOURNAL-001
// Upload und Verwerfen über den Einladungslink. Sperren, Zuordnung und Protokoll prüft
// `gwg-gast-dateien.test.ts` in der Datenbank, den ganzen Ablauf `einladung-db.test.ts`, die
// Phasen des Uploads `portal-upload.test.ts`.
import { mitLesedienst } from '@taxtronik/lesedienst/testing';
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guestDb } from './gast-datenbank';

const m = vi.hoisted(() => ({
  checkRateLimit: vi.fn(),
  checkIpOrGlobalLimit: vi.fn(),
  prepareBytesCommitWithTier: vi.fn(),
  legeInEingang: vi.fn(),
  kickJob: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock('@taxtronik/storage', () => ({
  prepareBytesCommitWithTier: m.prepareBytesCommitWithTier,
  legeInEingang: m.legeInEingang,
  MAX_UPLOAD_BYTES: 25 * 1024 * 1024,
}));
vi.mock('@taxtronik/db/tenant-context', () => import('./gast-datenbank'));
vi.mock('@/server/auth/rbac', async () => ({
  // F-03: echtes Fehler-Mapping statt Nachbau (toActionError, Fehlerklassen).
  ...(await import('@/server/actions/to-action-error')),
}));
vi.mock('@/server/rate-limit', () => ({
  checkRateLimit: m.checkRateLimit,
  checkIpOrGlobalLimit: m.checkIpOrGlobalLimit,
  getClientIp: vi.fn(() => '192.0.2.1'),
}));
vi.mock('@/server/logger', () => ({ log: { error: m.logError, warn: vi.fn() } }));
vi.mock('@/server/mail/kick', () => ({ kickJob: m.kickJob }));

import { discardOnboardingUploadAction, uploadIdImageAction } from '../actions';
import { MAX_UPLOAD_BYTES_BY_KIND } from '@/lib/upload-limits.mjs';
import { GENERIC_TOKEN_ERROR, hashInviteToken } from '@/server/gwg-onboarding/service';

const TOKEN = 'valid-looking-raw-token';
const UPLOAD = { documentId: 'document-1', versionId: 'version-1' };
const PREPARED = {
  tier: 'GWG',
  tenantId: 'tenant-1',
  targetBucket: 'gwg',
  targetKey: 'tenants/tenant-1/gwg/ausweis.bin',
  sha256: Buffer.alloc(32),
  sizeBytes: 1n,
  immutable: true,
  retentionUntil: new Date('2099-01-01T00:00:00.000Z'),
  detectedMime: 'application/pdf',
};

/** F-09: Datei binär als File in FormData; Metadaten vom File. */
function uploadFile(
  input: { fileName?: string; mimeType?: string; bytes?: Uint8Array; personName?: string } = {},
) {
  const { fileName = 'ausweis.pdf', mimeType = 'application/pdf', personName } = input;
  const upload = new FormData();
  const bytes = new Uint8Array(input.bytes ?? Buffer.from('a'));
  upload.set('file', new File([bytes], fileName, { type: mimeType }));
  return uploadIdImageAction({ token: TOKEN, kind: 'ID_DOCUMENT', personName }, upload);
}

/** Argumente des letzten Uploads in der Reihenfolge von `app.gwg_guest_upload`. */
const lastUpload = () => {
  const [fileName, mimeType, reportedMimeType, kind, personName, key, , sizeBytes, pdfPageCount] =
    guestDb.callsOf('gwg_guest_upload').at(-1)!.values;
  return { fileName, mimeType, reportedMimeType, kind, personName, key, sizeBytes, pdfPageCount };
};
const invite = (documents: { documentIds?: string[]; pendingDocumentIds?: string[] } = {}) => ({
  inviteId: 'invite-1',
  tenantId: 'tenant-1',
  clientId: 'client-1',
  clientKind: 'JURPERS',
  documentIds: [],
  pendingDocumentIds: [],
  ...documents,
});
const DONE = invite({ documentIds: [UPLOAD.documentId] });
const failsWith = (message: string) => () => {
  throw new Error(message);
};

describe('GwG-Onboarding Schreibaktionen', () => {
  mitLesedienst();

  beforeEach(() => {
    vi.resetAllMocks();
    m.checkRateLimit.mockResolvedValue({ ok: true });
    m.checkIpOrGlobalLimit.mockResolvedValue({ ok: true });
    m.prepareBytesCommitWithTier.mockResolvedValue(PREPARED);
    guestDb.reset();
    // Der Worker ist mit seiner Prüfung schon bei der ersten Nachfrage fertig.
    guestDb.answer('gwg_guest_invite', DONE);
    guestDb.answer('gwg_guest_upload', UPLOAD);
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 100 });
  });
  afterEach(() => vi.useRealTimers());

  it('gibt bei einem Lookup-Fehler keine rohe Datenbankmeldung preis', async () => {
    guestDb.answer('gwg_guest_invite', failsWith('password authentication failed for db-user'));

    await expect(uploadFile()).resolves.toEqual({ ok: false, error: GENERIC_TOKEN_ERROR });
    // F-05: der Fehler bleibt nicht still, das Log trägt weder Token noch Dateiname.
    expect(m.logError).toHaveBeenCalledExactlyOnceWith(
      {
        component: 'gwg-onboarding',
        action: 'upload',
        errName: 'Error',
        err: 'password authentication failed for db-user',
      },
      'gwg-onboarding: Einladung nicht ladbar',
    );
    expect(JSON.stringify(m.logError.mock.calls)).not.toMatch(/valid-looking-raw-token|ausweis/);
  });

  it('F-05: protokolliert einen Lookup-Fehler beim Verwerfen ohne Token', async () => {
    guestDb.answer('gwg_guest_invite', failsWith('Connection terminated unexpectedly'));

    await expect(discard()).resolves.toEqual({ ok: false, error: GENERIC_TOKEN_ERROR });
    expect(m.logError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ action: 'discard', err: 'Connection terminated unexpectedly' }),
      'gwg-onboarding: Einladung nicht ladbar',
    );
    expect(JSON.stringify(m.logError.mock.calls)).not.toContain(TOKEN);
  });

  it('F-05: protokolliert unbekannte oder geschlossene Einladungen nicht', async () => {
    guestDb.answer('gwg_guest_invite', null);

    await expect(uploadFile()).resolves.toEqual({ ok: false, error: GENERIC_TOKEN_ERROR });
    await expect(discard()).resolves.toEqual({ ok: false, error: GENERIC_TOKEN_ERROR });
    expect(m.logError).not.toHaveBeenCalled();
    expect(m.prepareBytesCommitWithTier).not.toHaveBeenCalled();
    expect(new Set(guestDb.names())).toEqual(new Set(['gwg_guest_invite']));
  });

  it('legt die Datei erst in den Eingang und trägt sie dann ungeprüft ein', async () => {
    const steps: string[] = [];
    m.legeInEingang.mockImplementation(async () => void steps.push('store'));
    guestDb.answer('gwg_guest_upload', () => (steps.push('eintragen'), UPLOAD));
    m.kickJob.mockImplementation((job: string) => void steps.push(job));

    await expect(uploadFile({ personName: ' Erika Muster ' })).resolves.toEqual({
      ok: true,
      ...UPLOAD,
    });
    expect(steps).toEqual(['store', 'eintragen', 'uploadAbschluss']);
    expect(lastUpload()).toEqual({
      fileName: 'ausweis.pdf',
      mimeType: 'application/pdf',
      reportedMimeType: 'application/pdf',
      kind: 'ID_DOCUMENT',
      personName: 'Erika Muster',
      key: PREPARED.targetKey,
      sizeBytes: 1n,
      pdfPageCount: null,
    });
    expect(new Set(guestDb.calls.map((call) => call.hash))).toEqual(
      new Set([hashInviteToken(TOKEN)]),
    );
  });

  // F-09: binärer FormData-Upload bis exakt zur GwG-Grenze (10 MB statt
  // effektiv ~7,5 MB über base64); ein Byte mehr scheitert vor jedem Storage-Zugriff.
  it('F-09: nimmt eine Datei genau an der Grenze an und lehnt ein Byte mehr vor dem Scan ab', async () => {
    const limit = MAX_UPLOAD_BYTES_BY_KIND.gwgOnboardingFile;
    const send = (size: number) =>
      uploadFile({ fileName: 'scan.jpg', mimeType: 'image/jpeg', bytes: new Uint8Array(size) });

    await expect(send(limit + 1)).resolves.toEqual({
      ok: false,
      error: 'Datei zu groß (max. 10 MB).',
    });
    expect(m.prepareBytesCommitWithTier).not.toHaveBeenCalled();

    await expect(send(limit)).resolves.toMatchObject({ ok: true });
    expect(m.prepareBytesCommitWithTier).toHaveBeenCalledWith(
      expect.objectContaining({ fileData: expect.any(Buffer), tier: 'GWG', tenantId: 'tenant-1' }),
    );
    expect(m.prepareBytesCommitWithTier.mock.calls[0]![0].fileData.length).toBe(limit);
  });

  it('GWG-SELF-ONBOARDING-001: nennt einen zu langen Dateinamen statt nur „Validierungsfehler“', async () => {
    await expect(uploadFile({ fileName: `${'a'.repeat(252)}.pdf` })).resolves.toEqual({
      ok: false,
      error: 'Dateiname: Höchstens 255 Zeichen.',
    });
    expect(m.checkIpOrGlobalLimit).not.toHaveBeenCalled();
  });

  it.each(['ip', 'token'])('nimmt über der Aufrufgrenze (%s) nichts an', async (limiter) => {
    const limit = limiter === 'ip' ? m.checkIpOrGlobalLimit : m.checkRateLimit;
    limit.mockResolvedValue({ ok: false, retryAfter: 120 });
    await expect(uploadFile()).resolves.toMatchObject({
      ok: false,
      error: expect.stringMatching(/^Zu viele Uploads.*2 Min\. warten\.$/),
    });
    expect(guestDb.calls).toEqual([]);
  });

  it('P-13 GWG-SELF-ONBOARDING-001: speichert die Seitenzahl einer hochgeladenen Ausweis-PDF an der Version', async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    pdf.addPage();
    await expect(uploadFile({ bytes: await pdf.save() })).resolves.toMatchObject({ ok: true });
    expect(lastUpload().pdfPageCount).toBe(2);
    // Unlesbare PDF: Upload bleibt möglich, die Ausschnittsprüfung zählt später erneut.
    await expect(uploadFile()).resolves.toMatchObject({ ok: true });
    expect(lastUpload().pdfPageCount).toBeNull();
    await expect(uploadFile({ mimeType: 'image/png' })).resolves.toMatchObject({ ok: true });
    expect(lastUpload().pdfPageCount).toBeNull();
  });

  it('meldet eine inzwischen geschlossene Einladung und stößt den Worker nicht an', async () => {
    guestDb.answer('gwg_guest_upload', null);
    await expect(uploadFile()).resolves.toMatchObject({
      ok: false,
      error: expect.stringMatching(/zwischenzeitlich abgeschlossen/),
    });
    expect(m.kickJob).not.toHaveBeenCalled();
  });

  it('trägt nichts ein, wenn der Speicher ausfällt, und nennt keine Einzelheiten', async () => {
    m.legeInEingang.mockRejectedValue(new Error('speicher.intern: AccessDenied'));
    const result = await uploadFile();
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).not.toContain('speicher.intern');
    expect(guestDb.callsOf('gwg_guest_upload')).toEqual([]);
  });

  it('wartet auf die Virenprüfung des Workers', async () => {
    const states = [invite(), invite({ pendingDocumentIds: [UPLOAD.documentId] }), DONE];
    guestDb.answer('gwg_guest_invite', () => states.shift());
    await expect(uploadFile()).resolves.toEqual({ ok: true, ...UPLOAD });
    expect(states).toEqual([]);
  });

  it('hält den Mandanten nicht auf, wenn die Virenprüfung länger dauert', async () => {
    guestDb.answer('gwg_guest_invite', invite({ pendingDocumentIds: [UPLOAD.documentId] }));
    await expect(uploadFile()).resolves.toEqual({ ok: true, ...UPLOAD });
  });

  it('verwirft eine Datei, die der Worker nicht freigibt, und sagt es', async () => {
    guestDb.answer('gwg_guest_invite', invite());
    guestDb.answer('gwg_guest_discard', 'DISCARDED');
    await expect(uploadFile()).resolves.toEqual({
      ok: false,
      error: expect.stringMatching(/^Die Virenprüfung hat die Datei nicht freigegeben/),
    });
    expect(guestDb.callsOf('gwg_guest_discard')[0]!.values).toEqual([UPLOAD.documentId]);
  });

  const documentId = '00000000-0000-4000-8000-000000000001';
  const discard = () => discardOnboardingUploadAction({ token: TOKEN, documentId });
  const NOT_REMOVED = 'Die Datei konnte nicht entfernt werden. Bitte versuchen Sie es erneut.';
  it.each([
    ['verworfen', 'DISCARDED', { ok: true }],
    ['bereits verworfen', 'GONE', { ok: true }],
    ['nicht verwerfbar', 'BLOCKED', { ok: false, error: NOT_REMOVED }],
    [
      'inzwischen geschlossen',
      'CLOSED',
      { ok: false, error: expect.stringContaining('zwischenzeitlich abgeschlossen') },
    ],
  ])('gibt den Stand der Datenbank weiter: %s', async (_case, outcome, expected) => {
    guestDb.answer('gwg_guest_discard', outcome);
    await expect(discard()).resolves.toEqual(expected);
    expect(guestDb.callsOf('gwg_guest_discard').map((call) => call.values)).toEqual([[documentId]]);
  });
});
