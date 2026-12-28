// =============================================================================
// Struktur-Guardrail: geschuetzte API-Routes muessen das passende Auth-Primitiv
// referenzieren. UI-/Server-Action-Tests reichen nicht fuer direkte API-Zugriffe:
// eine neue route.ts unter /api/staff oder /api/portal darf nicht versehentlich
// ohne staffAuth/portalAuth entstehen. Namen in Kommentaren und Strings zaehlen
// nicht. Die uebrigen Routen, jeden einzelnen Handler und den Mandantenzugriff
// prueft mandantenzugriff-authz.test.ts.
// =============================================================================

import { describe, expect, it } from 'vitest';
import { readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';
import { bezeichner, parseSource } from './use-server-sources';

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'app');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (entry === 'route.ts') out.push(p);
  }
  return out;
}

const protectedRouteFiles = walk(join(APP_DIR, 'api')).filter((file) => {
  const rel = relative(APP_DIR, file).replace(/\\/g, '/');
  return rel.startsWith('api/staff/') || rel.startsWith('api/portal/');
});

const ohneKommentare = (quelle: ts.SourceFile): string =>
  ts.createPrinter({ removeComments: true }).printFile(quelle);
const ruft = (quelle: ts.SourceFile, name: string): boolean =>
  bezeichner(quelle).split(' ').includes(`${name}(`);

interface AlternativeAuth {
  reason: string;
  validate: (source: string) => boolean;
}

const validatesKnowledgeStaffActionGuard = (source: string): boolean =>
  /import\s+\{[^}]*\bstaffActionGuard\b[^}]*\}\s+from\s+['"]@\/server\/actions\/staff-action['"]/.test(
    source,
  ) && /staffActionGuard\s*\(\s*\{\s*module:\s*['"]knowledge['"]\s*\}\s*\)/.test(source);

/** Genau die Weitergabe von `/api/live`, sonst nichts. */
const LIVENESS_ONLY: AlternativeAuth = {
  reason: 'reine Prozess-Liveness ohne Daten; lib/reachable-refresh.ts fragt sie vor dem Nachladen',
  validate: (source) => source.trim() === "export { GET } from '@/app/api/live/route';",
};

const ALTERNATIVE_AUTH: Record<string, AlternativeAuth> = {
  'api/staff/live/route.ts': LIVENESS_ONLY,
  'api/portal/live/route.ts': LIVENESS_ONLY,
  'api/staff/mandate-expansion/export/route.ts': {
    reason:
      'staffActionGuard erzwingt Staff-Session, konkretes Struktur-/Offboardingmodul und ADMIN/PARTNER bei Herausgabepaketen; Exportdienst prüft zusätzlich Mandant und Versionen',
    validate: (source) =>
      /import\s+\{[^}]*\bstaffActionGuard\b[^}]*\}\s+from\s+['"]@\/server\/actions\/staff-action['"]/.test(
        source,
      ) &&
      /await\s+staffActionGuard\s*\(/.test(source) &&
      /requireAdmin\s*:/.test(source) &&
      source.includes('mandateOffboarding') &&
      source.includes('mandateStructure') &&
      /if\s*\(\s*!guard\.ok\s*\)/.test(source),
  },
  // Welle 15 (P-11): Download des im Worker erzeugten DSGVO-Pakets; der zentrale
  // Guard bindet Staff-Session und ADMIN/PARTNER, der Dienst den Antrag.
  'api/staff/admin/dsgvo/[id]/export/route.ts': {
    reason:
      'staffActionGuard erzwingt Staff-Session und ADMIN/PARTNER; der Download-Dienst liefert nur das am Antrag gebundene, hashgeprüfte Paket',
    validate: (source) =>
      /import\s+\{[^}]*\bstaffActionGuard\b[^}]*\}\s+from\s+['"]@\/server\/actions\/staff-action['"]/.test(
        source,
      ) &&
      /await\s+staffActionGuard\s*\(\s*\{\s*requireAdmin\s*:\s*true/.test(source) &&
      /if\s*\(\s*!guard\.ok\s*\)/.test(source),
  },
  // Die Wissens-Anhangsrouten brauchen neben der Staff-Session zugleich die
  // Modulfreigabe und nutzen deshalb den zentralen Guard, der beides koppelt.
  'api/staff/knowledge/attachments/route.ts': {
    reason: 'der zentrale Staff-Action-Guard bindet Session und Wissensmodul zusammen',
    validate: validatesKnowledgeStaffActionGuard,
  },
  'api/staff/knowledge/attachments/[id]/route.ts': {
    reason: 'der zentrale Staff-Action-Guard bindet Session und Wissensmodul zusammen',
    validate: validatesKnowledgeStaffActionGuard,
  },
  // Token-gated Kalenderfeed fuer externe Kalender-Apps. verifyIcalToken()
  // ist hier das Auth-Primitive; eine Session waere fuer ICS-Abos ungeeignet.
  'api/portal/ical/[token]/route.ts': {
    reason: 'der Kalenderfeed muss sein dediziertes iCal-Token validieren',
    validate: (source) => /\bverifyIcalToken\s*\(/.test(source),
  },
  // Selbstheilungs-Logout mit zwei bewusst verschiedenen Vertrauensstufen:
  // GET darf nur lokale Cookies loeschen (kein globaler Session-Widerruf);
  // POST darf global widerrufen, muss dafuer aber Same-Origin pruefen und das
  // Widerrufssubjekt aus der signierten Staff-Session ableiten. Die engen
  // Aufrufmuster verhindern, dass ein blosses Importieren der Helfer genuegt.
  'api/staff/force-logout/route.ts': {
    reason:
      'GET darf nur lokal bereinigen; POST braucht Same-Origin und ein sessiongebundenes Widerrufssubjekt',
    validate: (source) =>
      /export\s+async\s+function\s+GET\s*\([^)]*\)[\s\S]*?return\s+logout\s*\(\s*req\s*,\s*false\s*\)/.test(
        source,
      ) &&
      /export\s+async\s+function\s+POST\s*\([^)]*\)[\s\S]*?assertSameOrigin\s*\(\s*req\s*,\s*env\.NEXTAUTH_URL\s*\)[\s\S]*?return\s+logout\s*\(\s*req\s*,\s*true\s*\)/.test(
        source,
      ) &&
      /if\s*\(\s*revoke\s*\)[\s\S]*?staffSessionSubject\s*\(\s*\)[\s\S]*?revokeAllSessions\s*\(\s*['"]staff['"]\s*,\s*staffId\s*\)/.test(
        source,
      ) &&
      /\bstaffSignOut\s*\(\s*\{\s*redirect:\s*false\s*\}\s*\)/.test(source),
  },
  // Portal-Logout bleibt bei defekter Auth.js-Abmeldung cookie-seitig
  // selbstheilend. Der zustandsaendernde globale Widerruf ist aber nur nach
  // Same-Origin-Pruefung zulaessig und wird an das signierte Session-Subjekt
  // gebunden; auch hier reicht die blosse Helfer-Praesenz nicht.
  'api/portal/logout/route.ts': {
    reason:
      'POST braucht Same-Origin und ein aus der signierten Portal-Session abgeleitetes Widerrufssubjekt',
    validate: (source) =>
      /export\s+async\s+function\s+POST\s*\([^)]*\)[\s\S]*?assertSameOrigin\s*\(\s*req\s*,\s*portalBaseUrl\s*\)[\s\S]*?if\s*\(\s*csrf\s*\)\s*return\s+csrf/.test(
        source,
      ) &&
      /portalSessionSubject\s*\(\s*\)[\s\S]*?revokeAllSessions\s*\(\s*['"]portal['"]\s*,\s*contactId\s*\)/.test(
        source,
      ) &&
      /\bportalSignOut\s*\(\s*\{\s*redirect:\s*false\s*\}\s*\)/.test(source),
  },
};

// TCMS Stufe 3 bzw. F6: Route Handler unter …/tcms/… bzw. …/fibu/… und
// …/taxone/… (Datei-Abrufe, Upload in den taxone-Eingang) prüfen Sitzung,
// Modul, Mandantenzugriff und Akteur im gemeinsamen Einstieg
// server/tcms/route.ts bzw. server/fibu/route.ts (staffAuth bzw. portalAuth
// als erster Aufruf). Import, Reihenfolge und erlaubte Methoden prüfen
// tcms-route-authz.test.ts und fibu-route-authz.test.ts.
const EINSTIEGE: ReadonlyArray<{ segmente: readonly string[]; modul: string; name: string }> = [
  { segmente: ['tcms'], modul: '@/server/tcms/route', name: 'tcms' },
  { segmente: ['fibu', 'taxone'], modul: '@/server/fibu/route', name: 'fibu' },
];

function einstiegAlternative(rel: string): AlternativeAuth | undefined {
  const ordner = rel.split('/').slice(0, -1);
  const treffer = EINSTIEGE.find((e) => e.segmente.some((s) => ordner.includes(s)));
  if (!treffer) return undefined;
  const einstieg = `${treffer.name}${rel.startsWith('api/staff/') ? 'MandantRoute' : 'PortalRoute'}`;
  return {
    reason: `${einstieg} aus ${treffer.modul} prüft Sitzung, Modul, Mandantenzugriff und Akteur`,
    validate: (source) =>
      new RegExp(
        `import\\s+\\{[^}]*\\b${einstieg}\\b[^}]*\\}\\s+from\\s+['"]${treffer.modul}['"]`,
      ).test(source) && new RegExp(`await\\s+${einstieg}\\s*\\(`).test(source),
  };
}

describe('geschuetzte API-Routes sind autorisiert (Struktur-Guardrail)', () => {
  it('findet die Staff-/Portal-API-Route-Flaeche', () => {
    expect(protectedRouteFiles.length).toBeGreaterThan(20);
  });

  it('erkennt die Einstiege des Tax-CMS und von fibu nur als Import aus ihrem Modul', () => {
    const fibu = einstiegAlternative('api/portal/taxone/[mandantId]/eingang/route.ts')!;
    expect(fibu.reason).toContain('fibuPortalRoute aus @/server/fibu/route');
    const gut =
      "import { fibuPortalRoute } from '@/server/fibu/route';\nconst r = await fibuPortalRoute();";
    expect(fibu.validate(gut)).toBe(true);
    expect(fibu.validate(gut.replace('@/server/fibu/route', './eigen'))).toBe(false);
    expect(fibu.validate(gut.replace('await fibuPortalRoute()', 'fibuPortalRoute'))).toBe(false);
    const staff = einstiegAlternative('api/staff/clients/[id]/fibu/x/route.ts')!;
    expect(staff.validate(gut)).toBe(false);
    expect(
      staff.validate(
        "import { fibuMandantRoute } from '@/server/fibu/route';\nconst r = await fibuMandantRoute(id);",
      ),
    ).toBe(true);
    expect(einstiegAlternative('api/staff/clients/[id]/tcms/x/route.ts')?.reason).toContain(
      'tcmsMandantRoute aus @/server/tcms/route',
    );
    expect(einstiegAlternative('api/portal/fibu-export/route.ts')).toBeUndefined();
  });

  it('zaehlt Namen in Kommentaren und Strings nicht', () => {
    const quelle = (text: string) => parseSource('route.ts', text);
    expect(ruft(quelle('const s = await staffAuth();'), 'staffAuth')).toBe(true);
    expect(ruft(quelle("/* staffAuth() */ log('staffAuth()');"), 'staffAuth')).toBe(false);
    expect(ohneKommentare(quelle('// await staffAuth()\nf();')).trim()).toBe('f();');
  });

  for (const file of protectedRouteFiles) {
    const rel = relative(APP_DIR, file).replace(/\\/g, '/');
    const quelle = parseSource(file);
    const expectedPrimitive = rel.startsWith('api/staff/') ? 'staffAuth' : 'portalAuth';
    const alternative = ALTERNATIVE_AUTH[rel] ?? einstiegAlternative(rel);

    it(`${rel}: referenziert ${expectedPrimitive} oder dokumentierte Alternative`, () => {
      const hasExpected = ruft(quelle, expectedPrimitive);
      const hasAlternative = alternative?.validate(ohneKommentare(quelle)) ?? false;
      expect(
        hasExpected || hasAlternative,
        `${rel} muss ${expectedPrimitive} oder eine explizit dokumentierte Alternative nutzen` +
          (alternative ? ` (${alternative.reason}).` : '.'),
      ).toBe(true);
    });
  }
});
