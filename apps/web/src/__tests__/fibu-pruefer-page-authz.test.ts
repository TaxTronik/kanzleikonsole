// =============================================================================
// Struktur-Guardrail der Prüferansicht /staff/pruefer (F6, ADR 0016;
// Vertragsregel FIBU-AUDITOR-ACCESS-001 von fibu). Quellstand:
// `fibu-auditor-page-authz.test.ts` (feat/fibu-modul @ 76ca3380), angepasst an
// den ausgegliederten Dienst.
// Fachkatalog: FIBU-AKTEUR-001
//
// Die Prüferansicht liegt außerhalb von `staff/(protected)` und damit außerhalb
// von staff-page-authz.test.ts und module-page-guard.test.ts. Hier gilt:
// - Jede Seite beginnt mit `fibuPrueferSeite(…)` (Prüfersitzung, eigene
//   nutzbare Freigabe, Modul, Dienst), das Layout mit `requireFibuAuditorPage()`;
//   nirgends `staffAuth()`.
// - Nur lesend: keine Server-Actions, keine POST-Formulare außer dem Abmelden;
//   Route Handler nur GET über `prueferDateiAntwort`.
// - Daten der Konsole nur über `fibuTenantLesen` in `_lib/seite.ts` bzw. die
//   Dokumentauslieferung in `_lib/datei.ts`; nie `withTenantContext`,
//   `prismaOwner` oder rohes SQL.
// - Anzeige nur über `@taxtronik/fibu-contract/anzeige`: keine eigene
//   Formatierung von Beträgen und Daten.
// - Umgekehrt bleibt die Staff-Oberfläche Prüferkonten verschlossen: das
//   geschützte Staff-Layout leitet sie um, jede Route unter /api/staff ruft
//   `staffAuth()` (direkt oder über einen geprüften Einstieg), und staffAuth()
//   liefert nur Konten der Art STAFF.
// =============================================================================

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { hasUseServerDirective } from './use-server-sources';

const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const PRUEFER_DIR = join(SRC_DIR, 'app', 'staff', 'pruefer');
const API_STAFF_DIR = join(SRC_DIR, 'app', 'api', 'staff');

function walk(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) {
      if (entry !== '__tests__') files.push(...walk(path));
    } else if (/\.tsx?$/.test(entry)) files.push(path);
  }
  return files;
}

const files = walk(PRUEFER_DIR);
const rel = (path: string) => relative(PRUEFER_DIR, path).replaceAll('\\', '/');
const quelle = (path: string) => readFileSync(path, 'utf8');
const seiten = files.filter((path) => /(?:^|\/)page\.tsx$/.test(rel(path)));
const routen = files.filter((path) => /(?:^|\/)route\.ts$/.test(rel(path)));

/** Rumpf der Default-Export-Funktion (ohne verschachtelte Funktionen). */
function defaultRumpf(path: string): string {
  const parsed = ts.createSourceFile(path, quelle(path), ts.ScriptTarget.Latest, true);
  const fn = parsed.statements.find(
    (s): s is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(s) &&
      (ts.getModifiers(s) ?? []).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword),
  );
  return fn?.body?.getText(parsed) ?? '';
}

describe('F6: Prüferansicht nur mit Prüfer-Einstieg und nur lesend', () => {
  it('kennt alle Seiten, Routen und das Layout', () => {
    expect(seiten.map(rel).sort()).toEqual([
      '[grantId]/belege/page.tsx',
      '[grantId]/exporte/page.tsx',
      '[grantId]/journal/page.tsx',
      '[grantId]/konten/[kontoId]/page.tsx',
      '[grantId]/konten/page.tsx',
      '[grantId]/page.tsx',
      'page.tsx',
    ]);
    expect(routen.map(rel).sort()).toEqual([
      '[grantId]/belege/[dokumentId]/route.ts',
      '[grantId]/exporte/[exportId]/route.ts',
    ]);
    expect(quelle(join(PRUEFER_DIR, 'layout.tsx'))).toContain('await requireFibuAuditorPage()');
  });

  it('jede Seite beginnt mit fibuPrueferSeite (mit der Freigabe aus der Adresse)', () => {
    for (const path of seiten) {
      const rumpf = defaultRumpf(path);
      const erwartet =
        rel(path) === 'page.tsx' ? 'fibuPrueferSeite()' : 'fibuPrueferSeite(grantId)';
      const erster = rumpf.indexOf(`await ${erwartet}`);
      expect(erster, rel(path)).toBeGreaterThan(-1);
      // Vor dem Einstieg nur `await params` (keine Daten, keine Suche).
      const davor = rumpf.slice(0, erster);
      expect(davor.match(/await /g)?.length ?? 0, rel(path)).toBeLessThanOrEqual(1);
      expect(davor, rel(path)).not.toMatch(/searchParams|fibuLesen|fibuTenantLesen/);
    }
  });

  it('Routen: nur GET, Prüfkette in _lib/datei.ts mit dem Einstieg zuerst', () => {
    for (const path of routen) {
      const source = quelle(path);
      expect(source.match(/export async function (\w+)/g), rel(path)).toEqual([
        'export async function GET',
      ]);
      expect(source, rel(path)).toContain('return prueferDateiAntwort(request');
    }
    const datei = quelle(join(PRUEFER_DIR, '_lib', 'datei.ts'));
    const einstieg = datei.indexOf('await fibuPrueferSeite(eingabe.grantId)');
    expect(einstieg).toBeGreaterThan(-1);
    expect(datei.indexOf('await referenzAusFibu(seite')).toBeGreaterThan(einstieg);
    expect(datei.indexOf('await loadDocumentDelivery(')).toBeGreaterThan(einstieg);
    // Offene Bindung, Mandant und neueste Fassung prüft die Datenbank; ein eigener Filter
    // auf Dokumente liefe ohne Mandantenzugriff ins Leere.
    expect(datei).toContain('load: async (tx) => {');
    expect(datei).toContain('await prueferFassungTx(tx, {');
    expect(datei).not.toContain('where:');
  });

  it('keine Staff-Sitzung, kein eigener DB-Zugriff, keine Actions, nur das Abmelden als POST', () => {
    for (const path of files) {
      const source = quelle(path);
      const parsed = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
      expect(hasUseServerDirective(parsed), rel(path)).toBe(false);
      expect(source, rel(path)).not.toMatch(
        /staffAuth\(|withTenantContext|withSystemContext|prismaOwner|\$queryRaw|\$executeRaw/,
      );
      expect(source, rel(path)).not.toMatch(/from ['"]@taxtronik\/db['"]/);
      expect(source, rel(path)).not.toMatch(/actions['"]/);
      const posts = [...source.matchAll(/<(?:form[^>]*method="post"|LogoutForm)[^>]*>/g)].map(
        (m) => m[0],
      );
      for (const form of posts) expect(form, rel(path)).toContain('/api/staff/force-logout');
    }
  });

  it('Konsole-Daten nur über fibuTenantLesen in _lib/seite.ts', () => {
    for (const path of files) {
      if (rel(path) === '_lib/seite.ts') continue;
      expect(quelle(path), rel(path)).not.toContain('fibuTenantLesen');
    }
  });

  it('keine eigene Formatierung: Beträge und Daten nur aus @taxtronik/fibu-contract/anzeige', () => {
    for (const path of files) {
      expect(quelle(path), rel(path)).not.toMatch(
        /toLocale\w*String|Intl\.|toFixed\(|new Date\(|\.slice\(0, 10\)/,
      );
    }
  });
});

describe('F6: Staff-Oberfläche bleibt Prüferkonten verschlossen', () => {
  it('der Guard der Prüferansicht und staffAuth() trennen nach Kontoart', () => {
    const guard = quelle(join(SRC_DIR, 'server', 'auth', 'fibu-auditor-page.ts'));
    expect(guard).toContain('const session = await fibuAuditorAuth();');
    const staff = quelle(join(SRC_DIR, 'server', 'auth', 'staff.ts'));
    expect(staff).toContain("return session?.user.accountKind === 'STAFF' ? session : null;");
    expect(staff).toContain(
      "return session?.user.accountKind === 'FIBU_AUDITOR' ? session : null;",
    );
  });

  it('das geschützte Staff-Layout leitet Prüferkonten vor allen Daten um', () => {
    const rumpf = defaultRumpf(join(SRC_DIR, 'app', 'staff', '(protected)', 'layout.tsx'));
    const umleitung = rumpf.indexOf("if (await fibuAuditorAuth()) redirect('/staff/pruefer');");
    expect(umleitung).toBeGreaterThan(rumpf.indexOf('await staffAuth()'));
    expect(umleitung).toBeLessThan(rumpf.indexOf('readStaffLayoutData('));
  });

  it('jede Route unter /api/staff prüft staffAuth (direkt oder über einen Einstieg)', () => {
    const EINSTIEGE: Readonly<Record<string, string>> = {
      staffActionGuard: join(SRC_DIR, 'server', 'actions', 'staff-action.ts'),
      tcmsMandantRoute: join(SRC_DIR, 'server', 'tcms', 'route.ts'),
      fibuMandantRoute: join(SRC_DIR, 'server', 'fibu', 'route.ts'),
    };
    for (const pfad of Object.values(EINSTIEGE)) {
      expect(quelle(pfad), pfad).toMatch(/const session = await staffAuth\(\);/);
    }
    const apiRouten = walk(API_STAFF_DIR).filter((path) => path.endsWith('route.ts'));
    expect(apiRouten.length).toBeGreaterThan(20);
    for (const path of apiRouten) {
      const name = relative(API_STAFF_DIR, path).replaceAll('\\', '/');
      const source = quelle(path);
      // Kein Weg an staffAuth vorbei zur rohen Sitzung oder zur Prüfersitzung.
      expect(source, name).not.toMatch(
        /fibuAuditorAuth|readStaffSurfaceSession|staffSessionFactory\.read\(/,
      );
      if (name === 'force-logout/route.ts') continue; // Abmelden: nur das eigene Cookie.
      if (name === 'live/route.ts') {
        // Erreichbarkeit: Die Antwort nennt nur, dass der Prozess läuft.
        const code = source.replace(/^\s*\/\/.*$/gm, '').trim();
        expect(code).toBe("export { GET } from '@/app/api/live/route';");
        continue;
      }
      const geprueft =
        /await staffAuth\(\)/.test(source) ||
        Object.keys(EINSTIEGE).some((einstieg) => new RegExp(`await ${einstieg}\\(`).test(source));
      expect(geprueft, name).toBe(true);
    }
  });
});
