import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const PROTECTED_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'app',
  'staff',
  '(protected)',
);

function walkPages(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) files.push(...walkPages(path));
    else if (entry === 'page.tsx') files.push(path);
  }
  return files;
}

const pages = walkPages(PROTECTED_DIR);

const SERVER_DIR = join(PROTECTED_DIR, '..', '..', '..', 'server');

/** Tax-CMS-Seitenhelfer aus server/tcms/seite.ts und ihr zentraler Guard. */
const TCMS_HELFER = ['tcmsMandantSeite', 'tcmsKanzleiSeite', 'tcmsAdminSeite'] as const;
const TCMS_SEITE = join(SERVER_DIR, 'tcms', 'seite.ts');

/** fibu-Seitenhelfer der Staff-Oberfläche aus server/fibu/seite.ts (F6). */
const FIBU_HELFER = ['fibuMandantSeite', 'fibuKanzleiSeite'] as const;
const FIBU_SEITE = join(SERVER_DIR, 'fibu', 'seite.ts');

/**
 * Erste Anweisung des Rumpfs (kein `{` davor) ist der zentrale Guard: Mandanten-
 * und Kanzleiseiten wie beim Tax-CMS; die Prüferansicht (/staff/pruefer,
 * außerhalb von (protected), eigene Sitzung) mit requireFibuAuditorPage, nie
 * der Staff-Sitzung. Die Prüferseiten prüft fibu-pruefer-page-authz.test.ts.
 */
const FIBU_GUARD_ZUERST = {
  fibuMandantSeite: /^[^{]*\{\s*const session = await requireClientPageAccess\(clientId\);/,
  fibuKanzleiSeite: /^[^{]*\{\s*const session = await requireStaffPage\(\);/,
  fibuPrueferSeite: /^[^{]*\{\s*const session = await requireFibuAuditorPage\(\);/,
};

/** Kanonisches Modul je Seitenhelfer: nur ein Import von dort zählt als zentraler Guard. */
const HELFER_MODULE: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['@/server/tcms/seite', TCMS_HELFER],
  ['@/server/fibu/seite', FIBU_HELFER],
];

/** Wert-Import von `helfer` (ohne Umbenennung) aus `modul`. */
function importiert(source: string, helfer: string, modul: string): boolean {
  const muster = new RegExp(`import\\s+\\{([^}]*)\\}\\s+from\\s+['"]${modul}['"]`, 'g');
  return [...source.matchAll(muster)].some((treffer) =>
    treffer[1]!
      .split(',')
      .map((teil) => teil.trim())
      .includes(helfer),
  );
}

/** Ruft die Seite einen Seitenhelfer, den sie aus seinem kanonischen Modul importiert? */
function nutztSeitenhelfer(source: string): boolean {
  return HELFER_MODULE.some(([modul, helfer]) =>
    helfer.some((name) => source.includes(`${name}(`) && importiert(source, name, modul)),
  );
}

/** Rumpf einer exportierten Konstante `name = cache(async function …)` bis zur nächsten. */
function helferRumpf(source: string, name: string): string {
  const start = source.indexOf(`export const ${name} = `);
  if (start < 0) return '';
  const ende = source.indexOf('\nexport ', start + 1);
  return source.slice(start, ende < 0 ? undefined : ende);
}

describe('staff page authorization guardrail', () => {
  it('keeps the protected page surface on centralized guards', () => {
    expect(pages.length).toBeGreaterThan(80);

    const violations = pages.flatMap((path) => {
      const source = readFileSync(path, 'utf8');
      const relativePath = relative(PROTECTED_DIR, path).replaceAll('\\', '/');
      // requireClientPageAccess und guardSubsumtionPage rufen requireStaffPage
      // selbst (client-page-authz.test.ts prüft die Mandanten-Seiten im Detail),
      // ebenso die Seitenhelfer des Tax-CMS (TCMS Stufe 3) und von fibu (F6),
      // diese nur als Import aus ihrem kanonischen Modul (Tests unten).
      const usesCentralGuard =
        source.includes('requireStaffPage(') ||
        source.includes('requireClientPageAccess(') ||
        source.includes('guardSubsumtionPage(') ||
        nutztSeitenhelfer(source);

      return usesCentralGuard && !source.includes('staffAuth(') ? [] : [relativePath];
    });

    expect(violations).toEqual([]);
  });

  it('lets the Tax-CMS page helpers start with the central guards', () => {
    const source = readFileSync(TCMS_SEITE, 'utf8');
    expect(helferRumpf(source, 'tcmsMandantSeite')).toMatch(
      /^[^]*?\{\s*const session = await requireClientPageAccess\(clientId\);/,
    );
    expect(helferRumpf(source, 'tcmsKanzleiSeite')).toContain(
      'const session = await requireStaffPage();',
    );
    expect(helferRumpf(source, 'tcmsAdminSeite')).toContain(
      'const session = await requireStaffPage({ admin: true',
    );
    for (const helfer of TCMS_HELFER) {
      expect(helferRumpf(source, helfer), helfer).not.toContain('staffAuth(');
    }
  });

  it('lets the fibu page helpers start with the central guards (F6)', () => {
    const source = readFileSync(FIBU_SEITE, 'utf8');
    for (const [helfer, muster] of Object.entries(FIBU_GUARD_ZUERST)) {
      expect(helferRumpf(source, helfer), helfer).toMatch(muster);
    }
    for (const helfer of [...FIBU_HELFER, 'fibuPrueferSeite', 'fibuPortalSeite']) {
      expect(helferRumpf(source, helfer), helfer).not.toMatch(/staffAuth\(|requireStaffSession\(/);
    }
  });

  it('rejects a fibu helper that loads before its guard (counter-check)', () => {
    const helfer = (rumpf: string) =>
      `export const fibuKanzleiSeite = cache(async function fibuKanzleiSeite(): Promise<\n  X\n> {\n${rumpf}\n});\nexport const y = 1;\n`;
    const muster = FIBU_GUARD_ZUERST.fibuKanzleiSeite;
    const guard = '  const session = await requireStaffPage();';
    expect(helferRumpf(helfer(guard), 'fibuKanzleiSeite')).toMatch(muster);
    for (const davor of [
      "  await requireModulePage('staff', 'fibu');",
      '  if (lade()) {\n    return null;\n  }',
    ]) {
      expect(helferRumpf(helfer(`${davor}\n${guard}`), 'fibuKanzleiSeite'), davor).not.toMatch(
        muster,
      );
    }
  });

  it('counts page helpers only when imported from their canonical module', () => {
    const seite = (kopf: string, helfer = 'fibuMandantSeite') =>
      `${kopf}\nexport default async function Page() {\n  const seite = await ${helfer}(id);\n}\n`;
    expect(
      nutztSeitenhelfer(seite("import { fibuMandantSeite } from '@/server/fibu/seite';")),
    ).toBe(true);
    expect(
      nutztSeitenhelfer(
        seite(
          "import { fibuLesen, fibuKanzleiSeite } from '@/server/fibu/seite';",
          'fibuKanzleiSeite',
        ),
      ),
    ).toBe(true);
    expect(
      nutztSeitenhelfer(
        seite("import { tcmsMandantSeite } from '@/server/tcms/seite';", 'tcmsMandantSeite'),
      ),
    ).toBe(true);
    for (const kopf of [
      "import { fibuMandantSeite } from './eigene-seite';",
      "import { fibuMandantSeite } from '@/server/tcms/seite';",
      "import { fibuKanzleiSeite as fibuMandantSeite } from '@/server/fibu/seite';",
      '',
    ]) {
      expect(nutztSeitenhelfer(seite(kopf)), kopf).toBe(false);
    }
    // Portal- und Prüfer-Einstiege sind kein Guard der Staff-Oberfläche.
    expect(
      nutztSeitenhelfer(
        seite("import { fibuPrueferSeite } from '@/server/fibu/seite';", 'fibuPrueferSeite'),
      ),
    ).toBe(false);
  });

  it('keeps admin pages on the explicit admin guard', () => {
    const violations = pages
      .filter((path) => relative(PROTECTED_DIR, path).replaceAll('\\', '/').startsWith('admin/'))
      .flatMap((path) => {
        const source = readFileSync(path, 'utf8');
        return source.includes('requireStaffPage({ admin: true')
          ? []
          : [relative(PROTECTED_DIR, path).replaceAll('\\', '/')];
      });

    expect(violations).toEqual([]);
  });
});
