// =============================================================================
// Struktur-Guardrail: Prüferkonten erscheinen in keiner Personenliste (F6).
// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-NOTIFICATION-RECIPIENT-001, FIBU-AKTEUR-001
//
// Offener Punkt „Prüferkonten in Personenlisten“ (Berichte
// 2026-12-16-fibu-anbindung.md, „Offen aus F5“, und 2026-12-16-fibu-modul.md).
// Ursache: Prüferkonten (FIBU_AUDITOR) liegen in staff_user und sind aktiv;
// Listen, Auswahlen und Empfängermengen fragten nur `active` (und den Tenant),
// und die gemeinsame Zugriffsregel ließ im Modus OPEN jedes aktive Konto durch.
// Abhilfe: die Bedingung NUR_PERSONAL aus @taxtronik/db/staff-client-access in
// jeder solchen Abfrage; die gemeinsame Zugriffsregel schließt Prüferkonten in der
// Datenbank aus (app.notification_recipient_has_access). Wirkung gegen PostgreSQL:
// server/db/__tests__/nur-personal-db.test.ts, regelgleichstand-db.test.ts.
//
// Dieser Guard prüft zweierlei:
// 1. Die bekannten Einstiege tragen die Bedingung (Anzahl je Datei).
// 2. Keine neue Abfrage auf staffUser filtert nur nach `active` ohne Rolle,
//   Recht, Kontoart oder IDs, außer den begründeten Ausnahmen unten.
// =============================================================================

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** Datei (relativ zum Repository) → Anzahl der Abfragen mit `...NUR_PERSONAL`. */
const EINSTIEGE: Readonly<Record<string, number>> = {
  'apps/worker/src/jobs/reminders-daily.ts': 1,
  'apps/web/src/server/db/assert-tenant.ts': 1,
  'apps/web/src/server/auth/magic-link.ts': 1,
  'apps/web/src/server/reminders/service.ts': 3,
  'apps/web/src/server/workflows/queries.ts': 1,
  'apps/web/src/server/tcms/personen.ts': 1,
  // Auswahllisten und Zuständigkeit aller Tax-CMS-Bereiche und des Portals.
  'apps/web/src/server/tcms/kanzlei-personen.ts': 1,
  'apps/web/src/server/tcms/programm/zustaendigkeit.ts': 1,
  'apps/web/src/app/staff/(protected)/absences/calendar/page.tsx': 1,
  'apps/web/src/app/staff/(protected)/admin/users/actions.ts': 3,
  'apps/web/src/app/staff/(protected)/calendar/actions.ts': 1,
  'apps/web/src/app/staff/(protected)/calendar/page.tsx': 1,
  'apps/web/src/app/staff/(protected)/clients/[id]/_data.ts': 1,
  'apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/_guard.ts': 1,
  'apps/web/src/app/staff/(protected)/phone-notes/page.tsx': 1,
  'apps/web/src/app/staff/(protected)/reminders/page.tsx': 1,
  'apps/web/src/app/staff/(protected)/reminders/[id]/page.tsx': 1,
};

/**
 * Abfragen nur nach `active`, die bewusst ohne NUR_PERSONAL bleiben
 * (`Datei#Zeileninhalt der Bedingung`), je mit Begründung.
 */
const AUSNAHMEN: Readonly<Record<string, string>> = {
  'apps/web/src/server/compliance/verfahrensdoku.ts#{ active: true }':
    'Mengengerüst der Verfahrensdokumentation zählt aktive Anmeldekonten; ob Prüferkonten getrennt ausgewiesen werden, ist offen (F6-Bericht)',
  'apps/web/src/server/auth/staff-login.ts#{ active: true, hardwareOnlyEnabledAt: null, passwordHash: startsWithLiteral(BCRYPT_HASH_PREFIX), }':
    'keine Personenliste: liefert nur, ob sich noch ein Konto mit bcrypt-Hash anmelden kann, und das können Prüferkonten auch',
};

const QUELLEN = ['apps/web/src', 'apps/worker/src', 'packages/db/src', 'packages/tax/src'];

function walk(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory)) {
    if (entry === '__tests__' || entry === 'node_modules' || entry === 'testing') continue;
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) files.push(...walk(path));
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) files.push(path);
  }
  return files;
}

/** Das `where`-Objekt jeder staffUser-Abfrage (Klammern gezählt), ohne Kommentare. */
function bedingungen(source: string): string[] {
  const ergebnis: string[] = [];
  const aufruf = /staffUser\.(?:findMany|findFirst|findUnique|count)\(\{/g;
  for (const treffer of source.matchAll(aufruf)) {
    const rest = source.slice(treffer.index + treffer[0].length);
    const start = rest.search(/\bwhere:\s*\{/);
    if (start < 0 || start > 300) continue;
    let tiefe = 0;
    let ende = -1;
    const ab = rest.indexOf('{', start);
    for (let i = ab; i < rest.length; i += 1) {
      if (rest[i] === '{') tiefe += 1;
      if (rest[i] === '}') tiefe -= 1;
      if (tiefe === 0) {
        ende = i;
        break;
      }
    }
    ergebnis.push(
      rest
        .slice(ab, ende + 1)
        .replace(/\/\/[^\n]*/g, '')
        .replace(/\s+/g, ' '),
    );
  }
  return ergebnis;
}

describe('F6: Prüferkonten in keiner Personenliste (NUR_PERSONAL)', () => {
  it('die Bedingung selbst: nur Konten der Art STAFF', () => {
    const quelle = readFileSync(join(ROOT, 'packages/db/src/staff-client-access.ts'), 'utf8');
    expect(quelle.replace(/\r\n/g, '\n')).toContain(
      "export const NUR_PERSONAL = {\n  accountKind: 'STAFF',\n} as const",
    );
  });

  it.each(Object.entries(EINSTIEGE))('%s trägt NUR_PERSONAL', (datei, anzahl) => {
    const quelle = readFileSync(join(ROOT, datei), 'utf8');
    expect(quelle.match(/\.\.\.NUR_PERSONAL\b/g)?.length ?? 0).toBe(anzahl);
    expect(quelle).toMatch(
      /import \{[^}]*\bNUR_PERSONAL\b[^}]*\} from '@taxtronik\/db\/staff-client-access';/,
    );
  });

  it('keine Abfrage nur nach `active` ohne Rolle, Recht, Kontoart oder IDs', () => {
    const funde: string[] = [];
    const genutzt = new Set<string>();
    for (const wurzel of QUELLEN) {
      for (const path of walk(join(ROOT, wurzel))) {
        const datei = relative(ROOT, path).replaceAll('\\', '/');
        for (const where of bedingungen(readFileSync(path, 'utf8'))) {
          if (!/\bactive: true\b/.test(where)) continue;
          if (/NUR_PERSONAL|accountKind|roles|permissions|\bid:/.test(where)) continue;
          const schluessel = `${datei}#${where}`;
          if (Object.hasOwn(AUSNAHMEN, schluessel)) genutzt.add(schluessel);
          else funde.push(schluessel);
        }
      }
    }
    expect(funde).toEqual([]);
    // Ausnahmen dürfen nicht veralten.
    expect([...genutzt].sort()).toEqual(Object.keys(AUSNAHMEN).sort());
  });
});
