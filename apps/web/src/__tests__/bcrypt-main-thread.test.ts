// Fachkatalog: ACCESS-TENANT-RLS-001
//
// bcrypt mit Kosten 12 belegt den Haupt-Thread je Vergleich oder Hash mehrere
// hundert Millisekunden; währenddessen antwortet der Web-Prozess niemandem.
// Alle Passwörter und Backup-Codes laufen deshalb über den Worker-Thread-Pool
// (server/auth/password-hash-pool.ts, Zugang über server/auth/staff-password.ts).
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { walkProductSources } from './use-server-sources';

const SRC = join(process.cwd(), 'src');
const BCRYPT_IMPORT = /\bfrom\s+['"]bcryptjs['"]|\b(?:import|require)\(\s*['"]bcryptjs['"]\s*\)/;

const ALLOWED: Record<string, string> = {
  'server/auth/password-hash-pool.ts': 'Programmtext des Worker-Threads.',
  'server/fibu/prueferkonto.ts': 'Modul fibu, eigener Arbeitsstrang; Umstellung dort offen.',
  'server/fibu/prueferkonto-verwaltung.ts':
    'Modul fibu, eigener Arbeitsstrang; Umstellung dort offen.',
};

describe('bcrypt nur im Worker-Thread-Pool', () => {
  it('keine Serverdatei importiert bcryptjs selbst', () => {
    const offenders = walkProductSources(SRC)
      .filter((file) => BCRYPT_IMPORT.test(readFileSync(file, 'utf8')))
      .map((file) => relative(SRC, file).replaceAll('\\', '/'))
      .filter((file) => !(file in ALLOWED));
    expect(offenders).toEqual([]);
  });

  it('erkennt die üblichen Importformen', () => {
    expect("import { hash } from 'bcryptjs';").toMatch(BCRYPT_IMPORT);
    expect("const bcrypt = await import('bcryptjs');").toMatch(BCRYPT_IMPORT);
    expect('const bcrypt = require("bcryptjs");').toMatch(BCRYPT_IMPORT);
    expect('// bcryptjs läuft im Worker').not.toMatch(BCRYPT_IMPORT);
  });
});
