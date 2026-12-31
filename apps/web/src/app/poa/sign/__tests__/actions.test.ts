// Fachkatalog: POA-SIGNING-CONFIRMATION-001
//
// Die öffentlichen Aktionen der Unterschriftsseite: Eingaben, Bremsen und Meldungen. Zähler,
// Code und Unterschrift prüft server/poa/__tests__/signing-link-db.test.ts gegen PostgreSQL.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  open: vi.fn(),
  request: vi.fn(),
  sign: vi.fn(),
  limit: vi.fn(),
}));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'user-agent': `Testbrowser${'x'.repeat(600)}` }),
}));
vi.mock('@/server/poa/signing-link', () => ({
  openSigningLink: m.open,
  requestSigningCode: m.request,
  signWithCode: m.sign,
}));
vi.mock('@/server/rate-limit', () => ({
  checkIpOrGlobalLimit: m.limit,
  getClientIp: () => '198.51.100.7',
}));

import { loadPoaForSigning, requestSigningOtpAction, signPoaAction } from '../actions';

const rawToken = 'poa-signing-token-0123456789abcdef';
const LINK = 'Link ungültig oder abgelaufen. Bitte fordern Sie einen neuen Link an.';

beforeEach(() => {
  vi.resetAllMocks();
  m.limit.mockResolvedValue({ ok: true });
});

describe('loadPoaForSigning', () => {
  it('meldet jeden Zustand des Links gleich, auch die IP-Grenze', async () => {
    m.open.mockResolvedValue(null);
    expect(await loadPoaForSigning(rawToken)).toEqual({ ok: false, error: LINK });
    m.limit.mockResolvedValue({ ok: false });
    expect(await loadPoaForSigning(rawToken)).toEqual({ ok: false, error: LINK });
    expect(m.open).toHaveBeenCalledOnce();
    expect(m.limit).toHaveBeenLastCalledWith('poa-load', '198.51.100.7', {
      max: 30,
      windowSec: 600,
    });
  });
});

describe('requestSigningOtpAction', () => {
  it('versendet ohne ausdrückliche Bestätigung keinen Code', async () => {
    expect(await requestSigningOtpAction({ rawToken, consentAccepted: false })).toEqual({
      ok: false,
      error: 'Bitte bestätigen Sie den Vollmachtsinhalt ausdrücklich.',
    });
    expect(m.request).not.toHaveBeenCalled();
  });

  it.each([
    [{ result: 'SENT' }, { ok: true }],
    [
      { result: 'UNCERTAIN' },
      { ok: false, versandUngewiss: true, error: expect.stringMatching(/^Es ließ sich nicht/) },
    ],
    [
      { result: 'FAILED' },
      { ok: false, error: expect.stringMatching(/konnte nicht versendet werden/) },
    ],
    [
      { result: 'WAIT', seconds: 61 },
      { ok: false, error: 'Zu viele Anfragen. Bitte 2 Min. warten.' },
    ],
    [{ result: 'LINK_LIMIT' }, { ok: false, error: expect.stringMatching(/^OTP-Limit/) }],
    [{ result: 'INVALID_LINK' }, { ok: false, error: LINK }],
  ])('meldet %j', async (ergebnis, antwort) => {
    m.request.mockResolvedValue(ergebnis);
    expect(await requestSigningOtpAction({ rawToken, consentAccepted: true })).toEqual(antwort);
  });
});

describe('signPoaAction', () => {
  const eingabe = { rawToken, otp: '123456', consentAccepted: true };

  it('unterschreibt nicht ohne ausdrückliche Bestätigung', async () => {
    expect(await signPoaAction({ ...eingabe, consentAccepted: false })).toEqual({
      ok: false,
      error: 'Bitte bestätigen Sie den Vollmachtsinhalt ausdrücklich.',
    });
    expect(m.sign).not.toHaveBeenCalled();
  });

  it.each(['12345', '1234567', '12345a', ''])(
    'zählt eine unvollständige Eingabe nicht: %j',
    async (otp) => {
      expect((await signPoaAction({ ...eingabe, otp })).ok).toBe(false);
      expect(m.sign).not.toHaveBeenCalled();
    },
  );

  it('gibt IP-Adresse und Browser des Requests in den Nachweis', async () => {
    m.sign.mockResolvedValue(true);
    expect(await signPoaAction(eingabe)).toEqual({ ok: true });
    expect(m.sign).toHaveBeenCalledExactlyOnceWith({
      rawToken,
      code: '123456',
      consentAccepted: true,
      ip: '198.51.100.7',
      userAgent: `Testbrowser${'x'.repeat(489)}`,
    });
  });

  it('unterscheidet falschen Code, gescheiterten Abschluss und erreichte Grenze', async () => {
    m.sign.mockResolvedValue(false);
    expect((await signPoaAction(eingabe)).error).toBe(
      'Link oder Code ungültig. Bitte fordern Sie einen neuen Signaturcode an.',
    );
    m.sign.mockRejectedValue(new Error('Verbindung weg'));
    expect((await signPoaAction(eingabe)).error).toBe(
      'Die Signatur konnte nicht sicher abgeschlossen werden. Bitte erneut versuchen.',
    );
    m.limit.mockResolvedValue({ ok: false, retryAfter: 90 });
    expect((await signPoaAction(eingabe)).error).toBe('Zu viele Versuche. Bitte 2 Min. warten.');
    expect(m.sign).toHaveBeenCalledTimes(2);
  });
});
