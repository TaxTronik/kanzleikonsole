// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Nach einer widerrufenen oder abgelaufenen Sitzung geht es über die Anmeldung
// zur aufgerufenen Seite zurück. Das geprüfte Ziel hängt nur loginPath
// (server/auth/login-path.ts) an; eine Seite mit wörtlicher Umleitung zur
// Anmeldung verlöre es wieder.
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';
import { walkProductSources } from './use-server-sources';

const SRC = join(process.cwd(), 'src');
const OHNE_ZIEL = /\bredirect\(\s*['"`]\/(?:staff|portal)\/login\b(?!\/)/;

const ALLOWED: Record<string, string> = {
  'app/page.tsx': 'Startseite ohne eigenen Inhalt; ein Ziel gibt es nicht.',
  'server/auth/fibu-auditor-page.ts': 'Modul fibu, eigener Arbeitsstrang; Umstellung dort offen.',
  'server/fibu/seite.ts': 'Modul fibu, eigener Arbeitsstrang; Umstellung dort offen.',
};

it('leitet nirgends ohne Rücksprungziel zur Anmeldung um', () => {
  const offenders = walkProductSources(SRC)
    .filter((file) => OHNE_ZIEL.test(readFileSync(file, 'utf8')))
    .map((file) => relative(SRC, file).replaceAll('\\', '/'))
    .filter((file) => !(file in ALLOWED));
  expect(offenders).toEqual([]);
});

it('erkennt die üblichen Formen der Umleitung', () => {
  expect("redirect('/staff/login');").toMatch(OHNE_ZIEL);
  expect("if (!session) redirect(\n  '/portal/login',\n);").toMatch(OHNE_ZIEL);
  expect('redirect(`/staff/login?returnTo=${ziel}`);').toMatch(OHNE_ZIEL);
  expect("redirect(await loginPath('staff'));").not.toMatch(OHNE_ZIEL);
  expect("redirect('/portal/login/verify?status=invalid');").not.toMatch(OHNE_ZIEL);
});
