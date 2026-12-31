#!/usr/bin/env node
// =============================================================================
// Trennung von Kanzlei und Portal am ausgelieferten Standalone-Server.
//
//   node scripts/ci/check-prozesstrennung.mjs <kanzlei-url> <portal-url> <apps/web>
//
// <apps/web> ist der Ordner apps/web des Standalone-Servers (im Image /app/apps/web); daraus
// stammen Seiten und Action-IDs je Prozess (apps/web/scripts/prozesse-trennen.mjs).
//
// Geprüft wird an beiden Servern:
//   - jede Seite und Route des anderen Prozesses antwortet mit 404, auch über Umwege
//     (Kodierung, Dateiendung, interne Kopfzeilen von Next);
//   - jede Server-Action des anderen Prozesses ist unbekannt, auf jedem Weg, auf dem Next
//     eine Action-ID annimmt: Kopfzeile, Kopfzeile mit Formularkörper, Formular ohne
//     JavaScript mit ID oder gebundener Referenz, als intern weitergeleitet markiert;
//   - am Prüflink läuft auch keine eigene Action: Die Kanzlei bedient ihn unter der
//     Portaladresse;
//   - im Image liegt kein Schlüssel von Next, und keine Anfrage erreicht mit dem, was dort
//     steht, die Vorschau oder das Erneuern von Seiten: Damit endete der Server;
//   - eine eigene Action läuft auf denselben Wegen. Ohne diese Gegenprobe bewiese eine
//     Ablehnung nur, dass die Anfrage falsch gebaut war.
//
// Ohne Nebenwirkungen: fremde Actions laufen nicht, die eigenen lesen nur.
// =============================================================================

import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { join } from 'node:path';
import { URL } from 'node:url';

const TEILER = '----prozesstrennung-0123456789';
const ID = '00000000-0000-4000-8000-000000000000';
const FRIST_MS = 30_000;

/**
 * Je Prozess eine Action ohne Nebenwirkung samt Argumenten und der Seite, zu der sie gehört.
 * `formular` läuft auf dem Weg „Formular mit ID“: Dort bekommt die Action das Formular selbst.
 */
export const EIGENE = {
  kanzlei: { seite: '/staff/login', action: 'hardwareLoginAvailabilityAction', argumente: [] },
  portal: {
    seite: '/poa/sign',
    action: 'loadPoaForSigning',
    argumente: [''],
    // Bricht ohne Token vor jeder Prüfung ab und leitet zurück auf die Seite.
    formular: { seite: '/portal/login/verify', action: 'confirmMagicLinkAction' },
  },
};

/** Rohe Anfrage: `fetch` normalisierte Pfade wie `/%73taff` oder `/a/../b` vorab. */
function anfrage(basis, pfad, { method = 'GET', headers = {}, body } = {}) {
  const ziel = new URL(basis);
  const client = ziel.protocol === 'https:' ? https : http;
  return new Promise((fertig, scheitert) => {
    const req = client.request(
      {
        host: ziel.hostname,
        port: ziel.port,
        path: pfad,
        method,
        headers: { ...headers, ...(body ? { 'content-length': Buffer.byteLength(body) } : {}) },
        timeout: FRIST_MS,
      },
      (res) => {
        const teile = [];
        res.on('data', (teil) => teile.push(teil));
        res.on('error', scheitert);
        res.on('end', () =>
          fertig({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(teile).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', scheitert);
    req.on('timeout', () => req.destroy(new Error('keine Antwort')));
    req.end(body);
  });
}

function formular(felder) {
  const teile = Object.entries(felder).map(
    ([name, wert]) =>
      `--${TEILER}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${wert}\r\n`,
  );
  return {
    body: `${teile.join('')}--${TEILER}--\r\n`,
    typ: `multipart/form-data; boundary=${TEILER}`,
  };
}

/** Die Wege, auf denen Next eine Action-ID annimmt. */
export const WEGE = {
  Kopfzeile: (id, argumente) => ({
    headers: { 'next-action': id, 'content-type': 'text/plain;charset=UTF-8' },
    body: JSON.stringify(argumente),
  }),
  'Kopfzeile mit Formularkörper': (id, argumente) => {
    const { body, typ } = formular({ 0: JSON.stringify(argumente) });
    return { headers: { 'next-action': id, 'content-type': typ }, body };
  },
  'Kopfzeile, als weitergeleitet markiert': (id, argumente) => ({
    headers: {
      'next-action': id,
      'x-action-forwarded': '1',
      'content-type': 'text/plain;charset=UTF-8',
    },
    body: JSON.stringify(argumente),
  }),
  'Formular mit ID': (id) => {
    const { body, typ } = formular({ [`$ACTION_ID_${id}`]: '' });
    return { headers: { 'content-type': typ }, body };
  },
  'Formular mit gebundener Referenz': (id, argumente) => {
    const { body, typ } = formular({
      $ACTION_REF_1: '',
      '$ACTION_1:0': JSON.stringify({ id, bound: '$@1' }),
      '$ACTION_1:1': JSON.stringify(argumente),
    });
    return { headers: { 'content-type': typ }, body };
  },
};

function rufeAction(basis, seite, weg, id, argumente = []) {
  const { headers, body } = WEGE[weg](id, argumente);
  return anfrage(basis, seite, {
    method: 'POST',
    headers: { origin: new URL(basis).origin, ...headers },
    body,
  });
}

const unbekannt = (antwort) =>
  [404, 409].includes(antwort.status) && antwort.headers['x-nextjs-action-not-found'] === '1';

/** Eintrag des Seitenmanifests → aufrufbarer Pfad; Platzhalter mit einer UUID gefüllt. */
export function pfadFuer(eintrag) {
  const teile = eintrag
    .split('/')
    .slice(1, -1)
    .filter((teil) => !/^\(.*\)$/u.test(teil))
    .map((teil) => (teil.startsWith('[') ? ID : teil));
  return `/${teile.join('/')}`;
}

export function liesProzesse(web) {
  const lies = (prozess, name) =>
    JSON.parse(readFileSync(join(web, 'prozesse', prozess, '.next/server', name), 'utf8'));
  return Object.fromEntries(
    ['kanzlei', 'portal'].map((prozess) => [
      prozess,
      {
        seiten: Object.keys(lies(prozess, 'app-paths-manifest.json')),
        actions: Object.entries(lies(prozess, 'server-reference-manifest.json').node).map(
          ([id, { exportedName }]) => ({ id, name: exportedName }),
        ),
      },
    ]),
  );
}

/** Umwege zu einem fremden Pfad: Der Proxy darf an keinem vorbeisehen. */
export function umwege(pfad) {
  const [, erster, ...rest] = pfad.split('/');
  const kodiert = `/%${erster.charCodeAt(0).toString(16)}${erster.slice(1)}`;
  const danach = rest.length > 0 ? `/${rest.join('/')}` : '';
  return [
    [`${kodiert}${danach}`],
    [`/${pfad}`],
    [`/_next/..${pfad}`],
    [`/_next/static/..%2f..${pfad}`],
    [`${pfad}/`],
    [`${pfad}.png`],
    [`${pfad}.rsc`],
    [`${pfad}?_rsc=1`, { rsc: '1' }],
    [`${pfad}?_rsc=1`, { rsc: '1', 'next-router-prefetch': '1' }],
    [pfad, { 'x-middleware-subrequest': 'src/proxy:src/proxy:src/proxy:src/proxy:src/proxy' }],
    ['/api/live', { 'x-matched-path': pfad, 'x-invoke-path': pfad }, 200],
    ['/', { 'x-middleware-rewrite': pfad, 'x-rewrite-url': pfad, 'x-original-url': pfad }, 307],
  ];
}

async function parallel(aufgaben, breite = 8) {
  const warteschlange = [...aufgaben];
  await Promise.all(
    Array.from({ length: breite }, async () => {
      for (let naechste = warteschlange.shift(); naechste; naechste = warteschlange.shift()) {
        await naechste();
      }
    }),
  );
}

/** Folgt höchstens einer Weiterleitung auf denselben Server (`//pfad` → `/pfad`). */
async function endstatus(basis, pfad, headers) {
  const antwort = await anfrage(basis, pfad, { headers });
  if (antwort.status !== 308) return antwort.status;
  const ziel = new URL(antwort.headers.location, basis);
  return (await anfrage(basis, ziel.pathname + ziel.search, { headers })).status;
}

async function pruefeRouten(basis, prozess, fremd, eigen, befunde) {
  const eigene = new Set(eigen.seiten);
  const pfade = [
    ...new Set(fremd.seiten.filter((seite) => !eigene.has(seite)).map((seite) => pfadFuer(seite))),
  ];
  const erwarte = async (pfad, headers, soll) => {
    const status = await endstatus(basis, pfad, headers);
    if (status !== soll) {
      const kopf = headers ? ` mit ${Object.keys(headers).join(', ')}` : '';
      befunde.push(`${prozess}: GET ${pfad}${kopf} -> ${status} (erwartet ${soll})`);
    }
  };
  const proben = pfade.flatMap((pfad) => [[pfad], [`${pfad}.png`], [pfad, { rsc: '1' }]]);
  const muster = pfade.filter((pfad) => /login$|\/documents\/|^\/api\/.*\/live$/u.test(pfad));
  proben.push(...muster.flatMap((pfad) => umwege(pfad)));
  await parallel(
    proben.map(
      ([pfad, headers, soll = 404]) =>
        () =>
          erwarte(pfad, headers, soll),
    ),
  );
  const start = prozess === 'portal' ? '/portal/login' : '/staff/login';
  await erwarte(start, undefined, 200);
  await erwarte('/api/live', undefined, 200);
  console.log(
    `${prozess}: ${pfade.length} fremde Seiten und Routen, ${proben.length} Aufrufe geprüft`,
  );
}

async function pruefeActions(basis, prozess, fremd, eigen, befunde) {
  const { formular: mitFormular, ...sonst } = EIGENE[prozess];
  for (const weg of Object.keys(WEGE)) {
    const { seite, action, argumente } =
      weg === 'Formular mit ID' && mitFormular ? mitFormular : sonst;
    const eigene = eigen.actions.find(({ name }) => name === action);
    if (!eigene) throw new Error(`Action ${action} fehlt im Prozess ${prozess}.`);
    const { status } = await rufeAction(basis, seite, weg, eigene.id, argumente);
    if (status !== 200 && status !== 303) {
      befunde.push(`${prozess}: eigene Action ${action}, ${weg} -> ${status}`);
    }
  }
  await parallel(
    fremd.actions.flatMap(({ id, name }) =>
      Object.keys(WEGE).map((weg) => async () => {
        const antwort = await rufeAction(basis, sonst.seite, weg, id);
        if (!unbekannt(antwort)) {
          befunde.push(`${prozess}: fremde Action ${name}, ${weg} -> ${antwort.status}`);
        }
      }),
    ),
  );
  console.log(
    `${prozess}: ${fremd.actions.length} fremde Actions auf ${Object.keys(WEGE).length} Wegen geprüft`,
  );
}

/** Der Prüflink ist der einzige Weg in die Kanzlei, den die Portaladresse durchlässt. */
async function pruefePrueflink(basis, eigen, befunde) {
  const pfad = `/audit-verify/${ID}`;
  const lesen = await anfrage(basis, pfad);
  if (lesen.status !== 200) befunde.push(`kanzlei: GET ${pfad} -> ${lesen.status}`);
  const { action, argumente } = EIGENE.kanzlei;
  const { id } = eigen.actions.find(({ name }) => name === action);
  for (const weg of Object.keys(WEGE)) {
    const { status } = await rufeAction(basis, pfad, weg, id, argumente);
    if (status !== 404) befunde.push(`kanzlei: Action am Prüflink, ${weg} -> ${status}`);
  }
}

/** Die Angaben zur Vorschau, die der Server eines Prozesses liest. */
function vorschauAngaben(web, prozess) {
  const lies = (name) =>
    JSON.parse(readFileSync(join(web, 'prozesse', prozess, '.next', name), 'utf8'));
  return [lies('prerender-manifest.json').preview, lies('server/preview-props.json')];
}

/** Next legt Schlüssel beim Bauen in Manifeste. Ein Image läuft überall, sie gälten in jeder Kanzlei. */
export function pruefeSchluessel(web) {
  const befunde = [];
  for (const prozess of ['kanzlei', 'portal']) {
    const manifest = join(web, 'prozesse', prozess, '.next/server/server-reference-manifest.json');
    if (JSON.parse(readFileSync(manifest, 'utf8')).encryptionKey) {
      befunde.push(`${prozess}: Schlüssel für Argumente von Server-Actions liegt im Image`);
    }
    const angaben = vorschauAngaben(web, prozess);
    if (!angaben.every((vorschau) => JSON.stringify(vorschau) === '{"previewModeId":false}')) {
      befunde.push(`${prozess}: Die Vorschau ist nicht abgeschaltet`);
    }
  }
  return befunde;
}

/** Kopfzeilen, mit denen Next eine Seite erneuert oder als Vorschau zeigt. */
const vorschauWege = (kennung) => [
  { 'x-prerender-revalidate': kennung },
  { 'x-prerender-revalidate': kennung, 'x-prerender-revalidate-if-generated': '1' },
  { cookie: `__prerender_bypass=${kennung}` },
];

/** Trifft eine Kennung, antwortet der Server nicht mehr; je Prozess zählt deshalb nur der erste Befund. */
async function pruefeVorschau(basis, prozess, kennungen) {
  const [login, geschuetzt] =
    prozess === 'portal' ? ['/portal/login', '/portal'] : ['/staff/login', '/staff'];
  for (const headers of kennungen.flatMap(vorschauWege)) {
    for (const [pfad, soll] of [
      [geschuetzt, 307],
      [login, 200],
    ]) {
      const status = await anfrage(basis, pfad, { headers }).then(
        (antwort) => antwort.status,
        (fehler) => fehler.message,
      );
      if (status !== soll) {
        const kopf = Object.keys(headers).join(', ');
        return [`${prozess}: GET ${pfad} mit ${kopf} -> ${status} (erwartet ${soll})`];
      }
    }
  }
  return [];
}

/** Prüft beide Server; liefert die Befunde (leer = in Ordnung). */
export async function pruefeProzesstrennung(urls, prozesse) {
  const befunde = [];
  for (const [prozess, anderer] of [
    ['kanzlei', 'portal'],
    ['portal', 'kanzlei'],
  ]) {
    const argumente = [urls[prozess], prozess, prozesse[anderer], prozesse[prozess], befunde];
    await pruefeRouten(...argumente);
    await pruefeActions(...argumente);
  }
  await pruefePrueflink(urls.kanzlei, prozesse.kanzlei, befunde);
  return befunde;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [kanzlei, portal, web] = process.argv.slice(2);
  if (!web) {
    console.error(
      'Aufruf: node scripts/ci/check-prozesstrennung.mjs <kanzlei-url> <portal-url> <apps/web>',
    );
    process.exit(2);
  }
  const befunde = [
    ...pruefeSchluessel(web),
    ...(await pruefeProzesstrennung({ kanzlei, portal }, liesProzesse(web))),
  ];
  const kennungen = ['kanzlei', 'portal'].flatMap((prozess) =>
    vorschauAngaben(web, prozess).map(({ previewModeId }) => String(previewModeId)),
  );
  const proben = [...new Set(['', ...kennungen])];
  befunde.push(
    ...(await pruefeVorschau(kanzlei, 'kanzlei', proben)),
    ...(await pruefeVorschau(portal, 'portal', proben)),
  );
  if (befunde.length > 0) {
    for (const befund of befunde) console.error(`FEHLER ${befund}`);
    process.exit(1);
  }
}
