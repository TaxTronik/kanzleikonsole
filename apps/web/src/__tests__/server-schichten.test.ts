// =============================================================================
// Schichten der Module in server/ (Struktur-Befund W1).
//
// Prüft die ESLint-Regel aus eslint.config.mjs mit der echten Konfiguration
// und hält die Tabelle SERVER_SCHICHTEN am Bestand: jedes Modul steht genau
// einmal darin, kein Teilbereich bleibt stehen, der nicht mehr gebraucht wird.
// =============================================================================

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { schichtverstoss, SERVER_SCHICHTEN } from '../../../../eslint.config.mjs';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const SERVER = join(ROOT, 'apps/web/src/server');
const eslint = new ESLint({ cwd: ROOT });

async function verstoesse(datei: string, code: string) {
  const [ergebnis] = await eslint.lintText(code, {
    filePath: join(ROOT, 'apps/web/src/server', datei),
  });
  return ergebnis!.messages.filter((m) => m.ruleId === 'schichten/nur-abwaerts');
}

const zeilen = async (datei: string, code: string) =>
  (await verstoesse(datei, code)).map((m) => m.line);

/** Dateien in server/ ohne Tests, mit / getrennt. */
const DATEIEN = readdirSync(SERVER, { recursive: true, encoding: 'utf8' })
  .map((datei) => datei.split(sep).join('/'))
  .filter((datei) => /\.tsx?$/.test(datei) && !/__tests__\/|\.test\./.test(datei));

/** Importe zwischen diesen Dateien als Pfadpaare. */
function importe(): Array<[von: string, nach: string]> {
  return DATEIEN.flatMap((von) =>
    [
      ...readFileSync(join(SERVER, von), 'utf8').matchAll(
        /(?:from\s+|import\s*\(\s*|^import\s+)'(@\/server\/|\.{1,2}\/)([^']+)'/gm,
      ),
    ].map(([, anfang, rest]): [string, string] => [
      von,
      anfang === '@/server/'
        ? rest!
        : relative(SERVER, resolve(SERVER, dirname(von), anfang! + rest!))
            .split(sep)
            .join('/'),
    ]),
  ).filter(([, nach]) => !nach.startsWith('..'));
}

describe('Schichten in server/', () => {
  it('meldet jeden Importweg in dieselbe oder eine höhere Schicht', async () => {
    await expect(
      zeilen(
        'gwg/w1-probe.ts',
        [
          "import { a } from '@/server/risk/export';",
          "import type { B } from '@/server/risk';",
          "export { c } from '../gwg-onboarding/service';",
          "export * from '@/server/reminders/access';",
          "export const d = () => import('@/server/fibu/dienst');",
          "export type E = import('@/server/tcms/dienst').E;",
        ].join('\n'),
      ),
    ).resolves.toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('meldet auch umgeleitete Pfade und verlangt bei dynamischen Importen ein festes Ziel', async () => {
    await expect(
      zeilen(
        'gwg/w1-probe.ts',
        [
          'export const a = () => import(`@/server/risk/export`);',
          'export const b = () => import(`../risk/export`);',
          "export { c } from '@/lib/../server/risk/export';",
          "export { d } from '@/server/gwg/../risk/export';",
          "export const e = () => import('@/server/' + 'risk/export');",
          'export const f = (pfad: string) => import(pfad);',
          'export const g = () => import(`@/server/logger`);',
        ].join('\n'),
      ),
    ).resolves.toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('lässt tiefere Schichten, das eigene Modul und Ziele außerhalb von server/ zu', async () => {
    const code = [
      "import { log } from '@/server/logger';",
      "import { rbac } from '@/server/auth/rbac';",
      "import { eigenes } from './verification';",
      "import { fmt } from '@/lib/fmt';",
      "import { z } from 'zod';",
      'export const alle = [log, rbac, eigenes, fmt, z];',
    ].join('\n');
    await expect(zeilen('gwg/w1-probe.ts', code)).resolves.toEqual([]);
    await expect(
      zeilen('gwg/__tests__/w1.test.ts', "export { a } from '@/server/risk';"),
    ).resolves.toEqual([]);
  });

  it('trennt Teilbereiche von ihrem Modul', async () => {
    // Die Rechte der Subsumtion liegen unter den Wiedervorlagen, die Subsumtion darüber.
    await expect(
      zeilen(
        'reminders/w1-probe.ts',
        "export { a } from '@/server/risk/rights';\nexport { b } from '@/server/risk/persistence';",
      ),
    ).resolves.toEqual([2]);
    // Der Einstieg darf das Modul benutzen, das Modul den Einstieg nicht.
    await expect(zeilen('mail/resend-guards.ts', "export { a } from './outbox';")).resolves.toEqual(
      [],
    );
    await expect(zeilen('mail/outbox.ts', "export { a } from './resend';")).resolves.toEqual([1]);
  });

  it('verlangt für ein neues Modul einen Platz in der Tabelle', async () => {
    const [meldung] = await verstoesse('w1neu/probe.ts', "export { log } from '@/server/logger';");
    expect(meldung!.message).toContain('server/w1neu steht in keiner Schicht');
  });

  it('führt jedes Modul genau einmal und keines ohne Dateien', () => {
    const eintraege = SERVER_SCHICHTEN.flat();
    expect(eintraege.filter((name, i) => eintraege.indexOf(name) !== i)).toEqual([]);
    const ordner = new Set(DATEIEN.filter((d) => d.includes('/')).map((d) => d.split('/')[0]!));
    expect(eintraege.filter((name) => !name.includes('/') && name !== '.').sort()).toEqual(
      [...ordner].sort(),
    );
    expect(
      eintraege.filter((name) => name.includes('/') && !DATEIEN.includes(`${name}.ts`)),
    ).toEqual([]);
  });

  it('führt nur Teilbereiche, die gebraucht werden', () => {
    const kanten = importe();
    expect(kanten.length).toBeGreaterThan(1_000);
    const offen = (schichten: string[][]) =>
      kanten.filter(([von, nach]) => schichtverstoss(von, nach, schichten));
    expect(offen(SERVER_SCHICHTEN)).toEqual([]);
    const entbehrlich = SERVER_SCHICHTEN.flat().filter(
      (name) =>
        name.includes('/') &&
        offen(SERVER_SCHICHTEN.map((s) => s.filter((eintrag) => eintrag !== name))).length === 0,
    );
    expect(entbehrlich).toEqual([]);
  });
});
