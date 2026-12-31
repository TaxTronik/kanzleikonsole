// Fachkatalog: ACCESS-TENANT-RLS-001
// Anmeldung per Link im Portal ohne Datenbank: Auftrag, Antwortfenster und Aufruf der
// Funktionen. Was die Funktionen zulassen, belegt portal-anmeldung-db.test.ts; Kontensuche,
// Token und Versand prüft der Worker (login-link-db.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  queries: [] as { sql: string; values: unknown[] }[],
  rows: [] as unknown[],
  kickJob: vi.fn(),
  workerIsActive: vi.fn(),
}));

vi.mock('@taxtronik/db/tenant-context', () => {
  const sql = async (parts: TemplateStringsArray, ...values: unknown[]) => {
    m.queries.push({ sql: parts.join('?').replace(/\s+/g, ' '), values });
    return m.rows;
  };
  return {
    withEmptyContext: async (fn: (tx: unknown) => unknown) =>
      fn({ $queryRaw: sql, $executeRaw: sql }),
  };
});
vi.mock('@/server/mail/kick', () => ({ kickJob: m.kickJob }));
vi.mock('@/server/jobs/worker-aktiv', () => ({ workerIsActive: m.workerIsActive }));

import { inspectMagicLink, requestMagicLink, verifyMagicLink } from '../magic-link';
import { hashToken } from '../token-hash';

const TOKEN = 'x'.repeat(43);
const REQUEST = { tenantSlug: 'default', email: 'kontakt@example.test', withoutIp: false };

beforeEach(() => {
  vi.clearAllMocks();
  m.queries = [];
  m.rows = [];
  m.workerIsActive.mockResolvedValue(true);
});
afterEach(() => vi.useRealTimers());

describe('requestMagicLink', () => {
  it('legt nur Adresse, Kanzlei, Ziel und fehlende IP ab und stößt den Versand an', async () => {
    await expect(
      requestMagicLink({ ...REQUEST, returnTo: '/portal/documents', withoutIp: true }),
    ).resolves.toEqual({ delayed: false });
    expect(m.queries).toEqual([
      {
        sql: expect.stringContaining('app.portal_login_link_request('),
        values: ['default', 'kontakt@example.test', '/portal/documents', true],
      },
    ]);
    expect(m.kickJob).toHaveBeenCalledExactlyOnceWith('loginLinkDeliver');
  });

  it('nennt eine Verzögerung nur nach dem Lebenszeichen des Workers', async () => {
    m.workerIsActive.mockResolvedValue(false);
    await expect(requestMagicLink(REQUEST)).resolves.toEqual({ delayed: true });
  });

  it('antwortet erst nach dem Antwortfenster von 250 bis 500 ms', async () => {
    vi.useFakeTimers();
    let settled = false;
    const pending = requestMagicLink(REQUEST).then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(249);
    expect(m.workerIsActive).toHaveBeenCalledOnce();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(251);
    await pending;
  });
});

describe('Einlösen', () => {
  it('übergibt nur den Hash, nie den Token', async () => {
    m.rows = [{ secret: null }];
    await inspectMagicLink(TOKEN);
    await verifyMagicLink(TOKEN);
    expect(m.queries.map(({ values }) => values)).toEqual([
      [hashToken(TOKEN)],
      [hashToken(TOKEN), null],
    ]);
    expect(JSON.stringify(m.queries)).not.toContain(TOKEN);
  });

  it('fragt für offensichtlich falsche Token und Kennungen nicht nach', async () => {
    await expect(inspectMagicLink('kurz')).resolves.toBeNull();
    await expect(verifyMagicLink('kurz')).resolves.toBeNull();
    await expect(verifyMagicLink(TOKEN, "' OR 1=1")).resolves.toBeNull();
    expect(m.queries).toEqual([]);
  });

  it('gibt nur das Geheimnis der Sitzung weiter, die die Datenbank ausgestellt hat', async () => {
    m.rows = [{ secret: 'geheimnis' }];
    await expect(verifyMagicLink(TOKEN)).resolves.toBe('geheimnis');
    m.rows = [{ secret: null }];
    await expect(verifyMagicLink(TOKEN)).resolves.toBeNull();
  });
});
