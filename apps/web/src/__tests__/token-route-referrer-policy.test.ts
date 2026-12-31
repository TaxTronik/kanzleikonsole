import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { prozessFuer } from '@/lib/prozess-routen';

describe('token-bearing route referrer policies', () => {
  it('pins audit verification URLs to no-referrer', () => {
    const config = readFileSync(new URL('../../next.config.mjs', import.meta.url), 'utf8');
    expect(config).toMatch(
      /source:\s*['"]\/audit-verify\/:path\*['"][\s\S]*?Referrer-Policy['"],\s*value:\s*['"]no-referrer['"]/,
    );
  });

  it.each(['/poa/sign', '/gwg-onboarding'])(
    'pins the portal token path %s to no-referrer',
    (pfad) => {
      const config = readFileSync(new URL('../../next.config.mjs', import.meta.url), 'utf8');
      expect(prozessFuer(pfad)).toBe('portal');
      expect(config).toContain(
        `source: '${pfad}/:path*',\n        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }]`,
      );
    },
  );

  // Unter `no-referrer` sendet der Browser Formulare ohne Skripte mit `Origin: null`; Next
  // weist sie ab. Den Token trägt der Link im Fragment, das kein Referer enthält.
  it('lets the payroll questionnaire name its origin', () => {
    const page = readFileSync(new URL('../app/payroll/employee/page.tsx', import.meta.url), 'utf8');
    expect(page).toContain("referrer: 'strict-origin'");
    expect(page).toMatch(/<form action=\{leaveEmployeeAction\}>/);
  });

  it('rate-limits expensive public verification per IP and per signed token', () => {
    const page = readFileSync(
      new URL('../app/audit-verify/[token]/page.tsx', import.meta.url),
      'utf8',
    );
    // IP-Bucket über checkIpOrGlobalLimit: `getClientIp` liefert null, wenn
    // kein vertrauenswürdiger Proxy-Header vorliegt. Roh interpoliert ergäbe
    // das den gemeinsamen Schlüssel "…:null" und ein einzelner Spammer sperrte
    // die Verifikation für alle externen Prüfer; der Helper fällt stattdessen
    // auf die großzügige Sturm-Obergrenze zurück (S-03).
    expect(page).toMatch(/checkIpOrGlobalLimit\(\s*'audit-verify-ip',/);
    expect(page).not.toMatch(/checkRateLimit\(`[^`]*\$\{ip\}/);
    // Token-Bucket bleibt ein direkter checkRateLimit — der Fingerprint ist
    // immer gesetzt, hier gibt es kein null-Problem.
    expect(page).toContain('audit-verify-token:');
    expect(page.match(/await checkRateLimit/g)).toHaveLength(1);
  });
});
