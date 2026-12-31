// Fachkatalog: ACCESS-TENANT-RLS-001
// Rücksprungziel nach der Anmeldung (V-4). Eine Regel für beide Oberflächen:
// Kein Ziel darf nach der Anmeldung auf einen fremden Host oder aus der eigenen
// Oberfläche hinaus führen, auch nicht erst, nachdem der Browser den Pfad
// aufgelöst hat.
import { describe, expect, it } from 'vitest';
import { DEFAULT_RETURN_TO, safeReturnTo } from '../return-to';

const HOST = 'https://kanzlei.example.test';

describe.each([
  ['staff', 'portal'],
  ['portal', 'staff'],
] as const)('safeReturnTo(%s)', (surface, other) => {
  const fallback = `/${surface}/dashboard`;

  it('ohne Ziel: Dashboard der Oberfläche', () => {
    expect(DEFAULT_RETURN_TO[surface]).toBe(fallback);
    for (const raw of [undefined, null, '', 7, ['/staff/x'], { toString: () => '/staff/x' }]) {
      expect(safeReturnTo(surface, raw)).toBe(fallback);
    }
  });

  it.each([
    'dashboard',
    'requests/4b1f?tab=dateien&q=a%20b',
    'tax-deadlines/group?kind=EST_VZ&period=2026-Q4#kopf',
    'clients?weiter=https%3A%2F%2Fandere.example',
  ])('behält /%s samt Query', (path) => {
    expect(safeReturnTo(surface, `/${surface}/${path}`)).toBe(`/${surface}/${path}`);
  });

  it.each([
    ['fremder Host', 'https://evil.example.de/%s/dashboard'],
    ['fremder Host ohne Schema', '//evil.example.de/%s/dashboard'],
    ['Backslash als Hosttrenner', '/\\evil.example.de/%s/'],
    ['Backslash im Pfad', '/%s/\\evil.example.de'],
    ['Skript', 'javascript:alert(1)//%s/'],
    ['ohne führenden Schrägstrich', '%s/dashboard'],
    ['Wurzel', '/'],
    ['Schnittstelle', '/api/%s/something'],
    ['ähnlicher Präfix', '/%s-extern/dashboard'],
    ['andere Oberfläche', `/${other}/dashboard`],
    ['andere Oberfläche über Punktsegmente', `/%s/../${other}/settings`],
    ['Schnittstelle über Punktsegmente', '/%s/../api/auth/signout'],
    ['Punktsegmente vor fremdem Host', '/%s/..//evil.example.de'],
    ['kodierte Punktsegmente', '/%s/%2e%2e//evil.example.de'],
    ['doppelt kodierte Punktsegmente', `/%s/%252e%252e/${other}/settings`],
    ['kodierter Schrägstrich', '/%s/%2F%2Fevil.example.de'],
    ['kodierter Rückstrich', '/%s/..%5c..%5cevil.example.de'],
    ['Rückstrich in der Abfrage', '/%s/x?y=\\evil.example.de'],
    ['Zeilenumbruch in den Punktsegmenten', '/%s/.\n.//evil.example.de'],
  ])('Angriff %s: Dashboard', (_case, pattern) => {
    expect(safeReturnTo(surface, pattern.replace('%s', surface))).toBe(fallback);
  });

  it('bleibt nach der Auflösung im Browser immer in der eigenen Oberfläche', () => {
    const parts = [
      '..',
      '.',
      '%2e%2e',
      '',
      '\t',
      'x',
      '//evil.example.de',
      '@evil.example.de',
      ':',
    ];
    for (const a of parts) {
      for (const b of parts) {
        for (const c of parts) {
          const target = safeReturnTo(surface, `/${surface}/${a}/${b}/${c}`);
          const resolved = new URL(target, HOST);
          expect(resolved.origin).toBe(HOST);
          expect(resolved.pathname.startsWith(`/${surface}/`)).toBe(true);
          // Auch der bereits aufgelöste Pfad liest sich nicht als fremder Host.
          expect(new URL(resolved.pathname, HOST).origin).toBe(HOST);
        }
      }
    }
  });
});
