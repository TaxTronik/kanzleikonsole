// Fachkatalog: ACCESS-TENANT-RLS-001
// Die Bestätigungsseite des Anmeldelinks schickt ein Formular an eine Server-Action. Solange
// die Skripte noch laden (oder ohne JavaScript), sendet der Browser es selbst. Unter
// `no-referrer` trägt diese Anfrage `Origin: null`, und Next beantwortet sie mit 500. Den
// Token hält auch `strict-origin` aus jedem Referer heraus.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config.mjs';

const SEITE = '../app/portal/(auth)/login/verify/page.tsx';

async function richtlinieFuer(pfad: string): Promise<string | undefined> {
  const regeln = await nextConfig.headers!();
  return regeln
    .filter(({ source }) => source === '/:path*' || source.startsWith(pfad))
    .flatMap(({ headers }) => headers)
    .filter(({ key }) => key === 'Referrer-Policy')
    .at(-1)?.value;
}

describe('Anmeldelink bestätigen, bevor die Skripte geladen sind', () => {
  it('die Seite sendet ihr Formular ohne Skript an eine Server-Action', () => {
    const quelle = readFileSync(new URL(SEITE, import.meta.url), 'utf8');
    expect(quelle).toMatch(/<form [^>]*action=\{confirmMagicLinkAction\}/);
  });

  it('der Browser darf den Ursprung des Formulars nennen, aber nie den Token', async () => {
    expect(['strict-origin', 'origin']).toContain(await richtlinieFuer('/portal/login/verify'));
  });
});
