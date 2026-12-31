// Kanzlei und Portal als zwei Prozesse: Jede Seite und Route gehört genau einem, und das
// Trennen der Manifeste nach dem Build (scripts/prozesse-trennen.mjs) hält sich daran. Den
// Start mit Umgebung und Datenbank prüft start-db.test.ts, den gebauten Server
// scripts/ci/check-prozesstrennung.mjs.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { trenne, trenneActions, trenneSeiten } from '../../scripts/prozesse-trennen.mjs';
import {
  pfadFuer,
  pruefeSchluessel,
  umwege,
} from '../../../../scripts/ci/check-prozesstrennung.mjs';
import { loesche, neuerOrdner, startordner } from './startordner';
import { PROZESSWEGE, pfadZuEintrag, prozessFuer, prozesswege } from '../lib/prozess-routen';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Einträge wie in Nexts app-paths-manifest.json: `/staff/(auth)/login/page`. */
const eintraege = readdirSync(join(SRC, 'app'), { recursive: true, withFileTypes: true })
  .filter((datei) => datei.isFile() && /^(?:page|route)\.tsx?$/u.test(datei.name))
  .map((datei) => {
    const ordner = relative(join(SRC, 'app'), datei.parentPath).replaceAll('\\', '/');
    return `/${ordner ? `${ordner}/` : ''}${datei.name.replace(/\.tsx?$/u, '')}`;
  });

describe('Routenliste der Prozesse', () => {
  it('ordnet jede Seite und Route genau einem Eintrag zu', () => {
    expect(eintraege.length).toBeGreaterThan(300);
    const falsch = eintraege.filter((eintrag) => prozesswege(pfadZuEintrag(eintrag)).length !== 1);
    expect(falsch).toEqual([]);
  });

  it('bedient in beiden Prozessen nur Start und Bereitschaft', () => {
    const beide = eintraege.map(pfadZuEintrag).filter((pfad) => prozessFuer(pfad) === 'beide');
    expect(beide.sort()).toEqual(['/', '/api/health', '/api/health/client-ip', '/api/live']);
  });

  it('führt keinen Eintrag ohne Seite, Route oder Datei', () => {
    const pfade = eintraege.map(pfadZuEintrag);
    // Dateien und Pfade von Next, keine Seiten.
    const dateien = new Set(['/_next/static', '/.well-known', '/identity-assets', '/icon.svg']);
    const leer = PROZESSWEGE.filter(({ pfad }) => !dateien.has(pfad)).filter(
      (weg) => !pfade.some((pfad) => prozesswege(pfad).includes(weg)),
    );
    expect(leer).toEqual([]);
  });

  it.each([
    ['/gwg-onboarding', 'portal'],
    ['/poa/sign/document', 'portal'],
    ['/payroll/employee', 'portal'],
    ['/portal/login/verify', 'portal'],
    ['/api/portal/ical/kennung', 'portal'],
    ['/audit-verify/kennung', 'kanzlei'],
    ['/api/integrations/n8n/v1/requests', 'kanzlei'],
    ['/api/n8n/overdue-requests', 'kanzlei'],
    ['/api/health/detail', 'kanzlei'],
    // Segmentgrenzen: ein ähnlicher Anfang reicht nicht.
    ['/staffel', null],
    ['/portal-alt', null],
    ['/poa', null],
    ['/api/health/anderes', null],
    ['/unbekannt', null],
  ])('%s gehört zu %s', (pfad, prozess) => {
    expect(prozessFuer(pfad)).toBe(prozess);
  });
});

const action = (name: string, ...seiten: string[]) => ({
  workers: Object.fromEntries(seiten.map((seite) => [seite, { moduleId: 1, async: false }])),
  filename: `src/${name}.ts`,
  exportedName: name,
});
const MANIFEST = {
  node: {
    aa: action('staffAction', 'app/staff/(auth)/login/page', 'app/staff/(protected)/work/page'),
    bb: action('portalAction', 'app/portal/(auth)/login/page'),
    cc: action('signPoaAction', 'app/poa/sign/page'),
  },
  edge: {},
  encryptionKey: 'platzhalter',
};
const VORSCHAU = {
  previewModeId: 'gebaut-1',
  previewModeSigningKey: 'gebaut-2',
  previewModeEncryptionKey: 'gebaut-3',
};
const SEITEN = Object.fromEntries(
  [
    '/page',
    '/_not-found/page',
    '/_global-error/page',
    '/api/live/route',
    '/staff/(auth)/login/page',
    '/staff/(protected)/work/page',
    '/portal/(auth)/login/page',
    '/poa/sign/page',
  ].map((eintrag) => [eintrag, `app${eintrag}.js`]),
);

describe('Trennung der Manifeste', () => {
  it('gibt jedem Prozess nur die eigenen Server-Actions', () => {
    const { encryptionKey: _, ...ohneSchluessel } = MANIFEST;
    const { kanzlei, portal } = trenneActions(MANIFEST);
    expect(kanzlei).toStrictEqual({
      ...ohneSchluessel,
      prozess: 'kanzlei',
      node: { aa: MANIFEST.node.aa },
    });
    expect(portal).toStrictEqual({
      ...ohneSchluessel,
      prozess: 'portal',
      node: { bb: MANIFEST.node.bb, cc: MANIFEST.node.cc },
    });
  });

  it.each([
    ['in beiden Prozessen', ['app/staff/(protected)/layout/page', 'app/portal/(auth)/login/page']],
    ['auf einer gemeinsamen Seite', ['app/page']],
    ['auf einer Seite ohne Prozess', ['app/neu/page']],
    ['ohne Seite', []],
  ])('bricht bei einer Aktion %s ab', (_fall, seiten) => {
    const node = { ...MANIFEST.node, dd: action('gemischtAction', ...seiten) };
    expect(() => trenneActions({ ...MANIFEST, node })).toThrow(/gemischtAction/u);
  });

  it('bricht bei Actions der Edge-Laufzeit ab', () => {
    expect(() => trenneActions({ ...MANIFEST, edge: { ee: action('x', 'app/page') } })).toThrow(
      /Edge/u,
    );
  });

  it('gibt jedem Prozess die eigenen und die gemeinsamen Seiten', () => {
    const { kanzlei, portal } = trenneSeiten(SEITEN);
    const gemeinsam = ['/page', '/_not-found/page', '/_global-error/page', '/api/live/route'];
    expect(Object.keys(kanzlei)).toEqual([
      ...gemeinsam,
      '/staff/(auth)/login/page',
      '/staff/(protected)/work/page',
    ]);
    expect(Object.keys(portal)).toEqual([
      ...gemeinsam,
      '/portal/(auth)/login/page',
      '/poa/sign/page',
    ]);
    expect(() => trenneSeiten({ ...SEITEN, '/neu/page': 'app/neu/page.js' })).toThrow(
      /\/neu\/page/u,
    );
  });
});

describe('Startordner und Einstieg', () => {
  const ordner: string[] = [];
  afterEach(() => ordner.splice(0).forEach(loesche));

  function standalone(): string {
    const app = neuerOrdner({
      '.next/server/app/seite.js': '',
      'assets/bild.svg': '',
      '.next/server/server-reference-manifest.json': MANIFEST,
      '.next/server/preview-props.json': VORSCHAU,
      '.next/prerender-manifest.json': { version: 4, routes: {}, preview: VORSCHAU },
      '.next/server/app-paths-manifest.json': SEITEN,
      'server.js': 'console.log(process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY);\n',
    });
    ordner.push(app);
    return app;
  }

  const lies = (app: string, prozess: string, name: string) =>
    JSON.parse(readFileSync(join(app, 'prozesse', prozess, '.next/server', name), 'utf8'));

  it('legt je Prozess einen Ordner mit eigenen Manifesten an und entfernt die ungeteilten', () => {
    const app = standalone();
    expect(trenne(app)).toEqual({
      kanzlei: { seiten: 6, actions: 1 },
      portal: { seiten: 6, actions: 2 },
    });
    expect(lies(app, 'kanzlei', 'server-reference-manifest.json').prozess).toBe('kanzlei');
    expect(Object.keys(lies(app, 'portal', 'server-reference-manifest.json').node)).toEqual([
      'bb',
      'cc',
    ]);
    expect(lies(app, 'portal', 'app-paths-manifest.json')).not.toHaveProperty(
      '/staff/(auth)/login/page',
    );
    for (const prozess of ['kanzlei', 'portal']) {
      const start = join(app, 'prozesse', prozess);
      expect(realpathSync(join(start, '.next/server/app'))).toBe(join(app, '.next/server/app'));
      expect(readFileSync(join(start, '.next/BUILD_ID'), 'utf8')).toBe('kennung');
      expect(realpathSync(join(start, 'assets'))).toBe(join(app, 'assets'));
      expect(existsSync(join(start, '.next/server/server-reference-manifest.js'))).toBe(false);
    }
    for (const rest of [
      'server.js',
      '.next/server/server-reference-manifest.json',
      '.next/server/server-reference-manifest.js',
      '.next/server/app-paths-manifest.json',
      '.next/server/preview-props.json',
      '.next/prerender-manifest.json',
    ]) {
      expect(existsSync(join(app, rest)), rest).toBe(false);
    }
  });

  it('lässt keinen Schlüssel von Next im Image und schaltet die Vorschau ab', () => {
    const app = standalone();
    trenne(app);
    expect(pruefeSchluessel(app)).toEqual([]);
    for (const prozess of ['kanzlei', 'portal']) {
      const { previewModeId } = lies(app, prozess, 'preview-props.json');
      // Next vergleicht mit `===`: weder ein Text noch eine fehlende Kopfzeile darf treffen.
      expect(previewModeId).toBe(false);
    }
    const inhalt = readdirSync(app, { recursive: true, withFileTypes: true })
      .filter((datei) => datei.isFile())
      .map((datei) => readFileSync(join(datei.parentPath, datei.name), 'utf8'))
      .join('\n');
    for (const gebaut of [MANIFEST.encryptionKey, ...Object.values(VORSCHAU)]) {
      expect(inhalt).not.toContain(gebaut);
    }
    // Ein Ordner mit den gebauten Dateien fällt der Prüfung auf.
    for (const prozess of ['kanzlei', 'portal']) {
      const next = join(app, 'prozesse', prozess, '.next');
      writeFileSync(join(next, 'server/server-reference-manifest.json'), JSON.stringify(MANIFEST));
      writeFileSync(join(next, 'server/preview-props.json'), JSON.stringify(VORSCHAU));
    }
    expect(pruefeSchluessel(app)).toHaveLength(4);
  });

  it('server.js leitet den Schlüssel der Server-Actions aus AUTH_SECRET ab', async () => {
    const app = standalone();
    trenne(app);
    const starte = (geheimnis: string) =>
      promisify(execFile)(process.execPath, [join(app, 'prozesse/portal/server.js')], {
        env: { ...process.env, AUTH_SECRET: geheimnis },
      });
    const eins = (await starte('eins')).stdout.trim();
    expect(Buffer.from(eins, 'base64')).toHaveLength(32);
    expect((await starte('eins')).stdout.trim()).toBe(eins);
    expect((await starte('zwei')).stdout.trim()).not.toBe(eins);
    await expect(starte('')).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('AUTH_SECRET'),
    });
  });

  it('start.mjs startet ohne gültige Prozessrolle nichts', async () => {
    const app = await startordner("console.log('gestartet');\n");
    ordner.push(app);
    const { TAXTRONIK_PROZESS: _, ...umgebung } = process.env;
    for (const prozess of [undefined, '', 'alle', 'worker', '../..']) {
      await expect(
        promisify(execFile)(process.execPath, [join(app, 'start.mjs')], {
          env: { ...umgebung, ...(prozess === undefined ? {} : { TAXTRONIK_PROZESS: prozess }) },
        }),
        prozess,
      ).rejects.toMatchObject({
        code: 1,
        stdout: '',
        stderr: expect.stringContaining('TAXTRONIK_PROZESS'),
      });
    }
  });
});

describe('Prüfung am gebauten Server (scripts/ci/check-prozesstrennung.mjs)', () => {
  it('füllt Platzhalter und lässt Gruppen weg', () => {
    expect(pfadFuer('/staff/(protected)/clients/[id]/page')).toMatch(
      /^\/staff\/clients\/[\da-f-]+$/u,
    );
    expect(pfadFuer('/api/portal/ical/[...rest]/route')).toMatch(
      /^\/api\/portal\/ical\/[\da-f-]+$/u,
    );
  });

  it('probiert Kodierung, Dateiendung und doppelten Schrägstrich', () => {
    const pfade = umwege('/staff/login').map(([pfad]) => pfad);
    expect(pfade).toEqual(
      expect.arrayContaining(['/%73taff/login', '//staff/login', '/staff/login.png']),
    );
  });
});
