// Meldung nach einem abgelehnten Upload: Die Routen begründen Ablehnungen im
// JSON-Feld `message` oder `error`, meist als Code. Der Reverse-Proxy begrenzt
// gleichzeitige Uploads und antwortet ohne JSON (Traefik mit 429, nginx in der
// Vorgabe mit 503). Kein Formular zeigt einen Code oder eine englische Meldung.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  sendUpload,
  UPLOAD_BUSY,
  UPLOAD_FAILED,
  UPLOAD_UNCONFIRMED,
  uploadErrorMessage,
} from '../upload-error';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

afterEach(() => vi.restoreAllMocks());

describe('uploadErrorMessage', () => {
  it.each([
    ['Traefik', new Response('max connections reached: 6', { status: 429 })],
    ['nginx', new Response('<html>503 Service Temporarily Unavailable</html>', { status: 503 })],
    ['Begrenzung der App', json(429, { error: 'rate_limited', retryAfter: 42 })],
  ])('bittet bei Überlastung um einen neuen Versuch: %s', async (_quelle, response) => {
    expect(await uploadErrorMessage(response)).toBe(UPLOAD_BUSY);
    expect(UPLOAD_BUSY).toContain('erneut versuchen');
  });

  it.each([
    [413, 'TOO_LARGE', 'Die Datei ist zu groß.'],
    [413, 'TOO_LARGE: 26214401 bytes', 'Die Datei ist zu groß.'],
    [422, 'INFECTED: Eicar-Test-Signature', 'Die Datei wurde vom Virenscanner abgewiesen.'],
    [502, 'SCAN_ERROR: connect ECONNREFUSED', 'Der Virenscan ist derzeit nicht verfügbar.'],
    [500, 'storage_error', UPLOAD_FAILED],
    [500, 'internal_error', UPLOAD_FAILED],
    [500, 'database_commit_failed', UPLOAD_FAILED],
    [401, 'unauthorized', 'Ihre Anmeldung ist abgelaufen.'],
    [403, 'feature_disabled', 'Uploads sind für diesen Bereich nicht freigeschaltet.'],
    [403, 'origin_mismatch', 'Bitte die Seite neu laden'],
    [404, 'not_found', 'Das Dokument wurde nicht gefunden'],
    [400, 'validation', 'Die Angaben zum Upload sind unvollständig oder ungültig.'],
    [400, 'invalid_multipart', 'Die Datei wurde nicht vollständig übertragen.'],
    [400, 'file_missing', 'Bitte eine Datei auswählen.'],
    [409, 'reference_changed', 'hat sich während des Uploads geändert'],
    // Meldung hinter dem Code: Prüfungen der Kanzleiroute.
    [400, 'CLIENT_NOT_FOUND: Mandant nicht gefunden.', 'Mandant nicht gefunden.'],
    // Unbekannter Code: Vorgabe statt Rohtext.
    [500, 'some_new_code', UPLOAD_FAILED],
    [500, 'SOME_NEW_CODE', UPLOAD_FAILED],
  ])('übersetzt %i %s', async (status, error, expected) => {
    const text = await uploadErrorMessage(json(status, { error }));
    expect(text).toContain(expected);
    expect(text).not.toContain(error);
    expect(text).toMatch(/^[A-ZÄÖÜ].*\.$/);
  });

  it('behält eine lesbare Begründung der App, message vor error', async () => {
    expect(
      await uploadErrorMessage(json(409, { error: 'locked_by_poa', message: 'Gesperrt.' })),
    ).toBe('Gesperrt.');
    expect(await uploadErrorMessage(json(503, { error: 'Wartung.' }))).toBe('Wartung.');
    expect(await uploadErrorMessage(json(403, { error: 'Modul deaktiviert.' }))).toBe(
      'Modul deaktiviert.',
    );
  });

  it.each([
    ['ohne JSON', new Response('<html>502 Bad Gateway</html>', { status: 502 }), UPLOAD_FAILED],
    ['ohne Text', json(500, {}), UPLOAD_FAILED],
    ['mit falschem Typ', json(500, { error: { code: 1 } }), UPLOAD_FAILED],
    ['mit null', json(500, null), UPLOAD_FAILED],
    ['Größengrenze des Proxys', new Response('', { status: 413 }), 'Die Datei ist zu groß.'],
    ['Anmeldung', new Response('', { status: 401 }), 'Ihre Anmeldung ist abgelaufen.'],
    ['Berechtigung', json(403, {}), 'Für diesen Upload fehlt die Berechtigung.'],
  ])('richtet sich sonst nach dem Status: %s', async (_fall, response, expected) => {
    expect(await uploadErrorMessage(response)).toContain(expected);
  });

  it('nimmt die Vorgabe des Formulars, wenn es eine nennt', async () => {
    expect(await uploadErrorMessage(json(503, { error: 'upload_failed' }), 'Erneut senden.')).toBe(
      'Erneut senden.',
    );
  });

  it('kennt jeden Code, den die Upload-Routen als error senden', async () => {
    const routes = [
      'app/api/staff/documents/commit/route.ts',
      'app/api/staff/documents/[id]/new-version/commit/route.ts',
      'app/api/portal/documents/commit/route.ts',
      'app/api/staff/knowledge/attachments/route.ts',
      'app/api/portal/inbox/batches/[id]/files/route.ts',
      'server/documents/upload-helpers.ts',
      'server/http/assert-same-origin.ts',
    ];
    const codes = new Set(
      routes.flatMap((route) =>
        [
          ...readFileSync(join(process.cwd(), 'src', route), 'utf8').matchAll(
            /error: '([A-Za-z_]+)'(?!,\s*message)/g,
          ),
        ].map((match) => match[1]!),
      ),
    );
    expect(codes.size).toBeGreaterThan(12);
    for (const code of codes) {
      const text = await uploadErrorMessage(json(500, { error: code }));
      expect(text, code).not.toContain(code);
      expect(text, code).toMatch(/^[A-ZÄÖÜ].*\.$/);
    }
  });
});

describe('sendUpload', () => {
  it('sendet das Formular und gibt die Antwort zurück', async () => {
    const accepted = json(200, { documentId: 'd' });
    const request = vi.fn(async () => accepted);
    const body = new FormData();
    expect(await sendUpload('/ziel', body, request)).toBe(accepted);
    expect(request).toHaveBeenCalledExactlyOnceWith('/ziel', { method: 'POST', body });
  });

  it('meldet eine Ablehnung mit ihrer Begründung', async () => {
    const failure = sendUpload('/ziel', new FormData(), async () =>
      json(413, { error: 'TOO_LARGE' }),
    );
    await expect(failure).rejects.toThrow('Die Datei ist zu groß.');
  });

  it('macht aus einer abgebrochenen Verbindung keine englische Browsermeldung', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failure = sendUpload('/ziel', new FormData(), async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(failure).rejects.toThrow(UPLOAD_UNCONFIRMED);
  });
});
