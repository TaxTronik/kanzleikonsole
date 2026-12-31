#!/usr/bin/env node
// =============================================================================
// Trennt den Standalone-Server nach `next build` in Kanzlei und Portal.
//
//   apps/web/prozesse/<rolle>/   Startordner je Prozess: server.js als Kopie, zwei
//                                gekürzte Manifeste, alles übrige als Verknüpfung
//
// Next löst Server-Actions zur Laufzeit allein über server-reference-manifest.json auf,
// für jede Seite und auch dann, wenn die Aktion zu einer anderen Seite gehört. Ohne den
// Filter führt jede Seite des Portals jede Aktion der Kanzlei aus. app-paths-manifest.json
// ist die Liste der Seiten und Routen; was dort fehlt, gibt es für den Router nicht.
//
// Next backt außerdem Schlüssel in das Image: einen für verschlüsselte Argumente von
// Server-Actions und drei für die Vorschau. Alle entfallen hier. Sie je Prozess zu bauen,
// genügte nicht: Beide Container enthalten beide Ordner, und ein veröffentlichtes Image läuft
// in vielen Kanzleien. Den ersten leitet server.js beim Start aus AUTH_SECRET ab. Die Vorschau
// nutzt niemand; mit ihrer Kennung beendete eine einzige Anfrage ohne Anmeldung den Server.
//
// Die Trennung ist Teil des Builds, damit der Server im Betrieb nichts schreibt und beide
// Prozesse aus demselben Ordner starten können. Der ungeteilte Einstieg entfällt.
//
// Bricht ab, wenn eine Aktion in beiden Prozessen läge oder eine Seite in keinem.
//
// Bündelt außerdem start.ts zu start.mjs, dem Einstieg des Images.
// =============================================================================

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { build } from 'esbuild';
import { pfadZuEintrag, prozessFuer } from '../src/lib/prozess-routen.ts';

export const PROZESSE = ['kanzlei', 'portal'];

/** Fehlerseiten von Next: ohne eigenen Pfad, gehören zu jedem Prozess. */
const FEHLERSEITEN = new Set(['/_not-found/page', '/_global-error/page']);

const ACTIONS = 'server-reference-manifest.json';
const SEITEN = 'app-paths-manifest.json';
const VORSCHAU = 'preview-props.json';
const VORGERENDERT = 'prerender-manifest.json';

const VORSPANN = `import { hkdfSync } from 'node:crypto';
if (!process.env.AUTH_SECRET) throw new Error('AUTH_SECRET fehlt; der Webserver startet nicht.');
process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY = Buffer.from(
  hkdfSync('sha256', process.env.AUTH_SECRET, '', 'taxtronik/server-actions', 32),
).toString('base64');
`;

/**
 * Next vergleicht die Kennung mit `===` gegen Kopfzeile und Cookie; `false` trifft kein Text.
 * Fehlte sie, träfe sie jede Anfrage ohne Kopfzeile. Die beiden anderen Schlüssel liest Next erst
 * nach einem Treffer.
 */
const OHNE_VORSCHAU = { previewModeId: false };

function prozessDerSeite(eintrag) {
  return FEHLERSEITEN.has(eintrag) ? 'beide' : prozessFuer(pfadZuEintrag(eintrag));
}

/** Einträge des Seitenmanifests je Prozess; wirft bei einer Seite ohne Prozess. */
export function trenneSeiten(seiten) {
  const ohne = Object.keys(seiten).filter((eintrag) => prozessDerSeite(eintrag) === null);
  if (ohne.length > 0) {
    throw new Error(
      `Seiten ohne Prozess (src/lib/prozess-routen.ts ergänzen):\n  - ${ohne.join('\n  - ')}`,
    );
  }
  const fuer = (prozess) =>
    Object.fromEntries(
      Object.entries(seiten).filter(([eintrag]) =>
        ['beide', prozess].includes(prozessDerSeite(eintrag)),
      ),
    );
  return { kanzlei: fuer('kanzlei'), portal: fuer('portal') };
}

/** Actions-Manifest je Prozess, ohne den gebauten Schlüssel; wirft bei einer Aktion, die nicht genau einem gehört. */
export function trenneActions(manifest) {
  if (Object.keys(manifest.edge ?? {}).length > 0) {
    throw new Error('Actions der Edge-Laufzeit sind nicht vorgesehen.');
  }
  const geteilt = { kanzlei: {}, portal: {} };
  const fehler = [];
  for (const [id, action] of Object.entries(manifest.node)) {
    const seiten = Object.keys(action.workers);
    const prozesse = new Set(seiten.map((seite) => prozessDerSeite(seite.replace(/^app/u, ''))));
    const [prozess] = prozesse;
    if (prozesse.size === 1 && PROZESSE.includes(prozess)) geteilt[prozess][id] = action;
    else fehler.push(`${action.exportedName} (${action.filename}): ${seiten.join(', ')}`);
  }
  if (fehler.length > 0) {
    throw new Error(
      `Server-Actions, die nicht genau einem Prozess gehören:\n  - ${fehler.join('\n  - ')}`,
    );
  }
  const ohneSchluessel = { ...manifest };
  delete ohneSchluessel.encryptionKey;
  const fuer = (prozess) => ({ ...ohneSchluessel, prozess, node: geteilt[prozess], edge: {} });
  return { kanzlei: fuer('kanzlei'), portal: fuer('portal') };
}

function verknuepfe(ziel, link) {
  symlinkSync(relative(dirname(link), ziel), link);
}

/** Verknüpft alle Einträge eines Ordners außer den genannten in den Startordner. */
function verknuepfeInhalt(von, nach, ausser) {
  mkdirSync(nach, { recursive: true });
  for (const name of readdirSync(von)) {
    if (!ausser.has(name)) verknuepfe(join(von, name), join(nach, name));
  }
}

/** Legt die Startordner in `app` (apps/web des Standalone-Ordners) an. */
export function trenne(app) {
  const server = join(app, '.next/server');
  const lies = (name) => JSON.parse(readFileSync(join(server, name), 'utf8'));
  const seiten = trenneSeiten(lies(SEITEN));
  const actions = trenneActions(lies(ACTIONS));
  const vorgerendert = lies(join('..', VORGERENDERT));

  const wurzel = join(app, 'prozesse');
  rmSync(wurzel, { recursive: true, force: true });
  for (const prozess of PROZESSE) {
    const ziel = join(wurzel, prozess);
    verknuepfeInhalt(app, ziel, new Set(['.next', 'prozesse', 'public', 'server.js', 'start.mjs']));
    verknuepfeInhalt(
      join(app, '.next'),
      join(ziel, '.next'),
      new Set(['server', 'static', VORGERENDERT]),
    );
    // Das zweite Actions-Manifest (.js) liest der Server nicht.
    verknuepfeInhalt(
      server,
      join(ziel, '.next/server'),
      new Set([ACTIONS, SEITEN, VORSCHAU, 'server-reference-manifest.js']),
    );
    writeFileSync(join(ziel, '.next/server', VORSCHAU), JSON.stringify(OHNE_VORSCHAU));
    writeFileSync(
      join(ziel, '.next', VORGERENDERT),
      JSON.stringify({ ...vorgerendert, preview: OHNE_VORSCHAU }),
    );
    writeFileSync(join(ziel, '.next/server', ACTIONS), JSON.stringify(actions[prozess]));
    writeFileSync(join(ziel, '.next/server', SEITEN), JSON.stringify(seiten[prozess], null, 2));
    // Kopie, keine Verknüpfung: server.js wechselt in den Ordner, in dem es liegt.
    writeFileSync(join(ziel, 'server.js'), VORSPANN + readFileSync(join(app, 'server.js'), 'utf8'));
    // Kommen erst beim Zusammenstellen des Images dazu.
    verknuepfe(join(app, 'public'), join(ziel, 'public'));
    verknuepfe(join(app, '.next/static'), join(ziel, '.next/static'));
  }
  for (const name of [
    ACTIONS,
    SEITEN,
    VORSCHAU,
    'server-reference-manifest.js',
    join('..', VORGERENDERT),
  ]) {
    rmSync(join(server, name), { force: true });
  }
  rmSync(join(app, 'server.js'));
  return Object.fromEntries(
    PROZESSE.map((prozess) => [
      prozess,
      {
        seiten: Object.keys(seiten[prozess]).length,
        actions: Object.keys(actions[prozess].node).length,
      },
    ]),
  );
}

/** `pg` bleibt draußen: Der Standalone-Ordner enthält es, der Server nutzt dieselbe Fassung. */
export async function buendleStart(ziel) {
  await build({
    entryPoints: [fileURLToPath(new URL('../start.ts', import.meta.url))],
    outfile: ziel,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    external: ['pg'],
    legalComments: 'none',
    logLevel: 'warning',
  });
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const app = join(web, '.next/standalone/apps/web');
  if (!existsSync(join(app, 'server.js'))) {
    throw new Error('[prozesse] Kein frischer Standalone-Server; zuerst next build ausführen.');
  }
  await buendleStart(join(app, 'start.mjs'));
  for (const [prozess, { seiten, actions }] of Object.entries(trenne(app))) {
    console.log(`[prozesse] ${prozess}: ${seiten} Seiten und Routen, ${actions} Server-Actions.`);
  }
}
