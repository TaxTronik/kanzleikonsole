// =============================================================================
// Kern der Betriebs-CLI: .env und Rotationszustand lesen, pruefen, schreiben.
//
// Einzige Fassung dieser Regeln. ./taxtronik ruft sie ueber betrieb()
// (scripts/ops/env.sh) auf, die Setup- und Startskripte (scripts/setup.sh,
// scripts/setup.ps1, scripts/win/*.ps1) direkt mit node. Node fuehrt die Datei
// ohne Uebersetzung aus: nur loeschbare Typangaben, nur node:-Module. So ist die
// eingecheckte Datei genau die, die laeuft, auch vor `pnpm install`.
//
//   env lesen  <datei>
//   env get    <datei> <KEY>             Wert von KEY, leer wenn nicht gesetzt
//   env set    <datei> [<KEY>]           Wert aus BETRIEB_WERT; ohne KEY Paare auf
//                                        stdin (Zeilen KEY und Wert im Wechsel)
//   env unset  <datei> <KEY>
//   env create <datei> <vorlage> [<KEY> <bytes>]
//                                        fehlende Datei aus der Vorlage anlegen, auf
//                                        Wunsch gleich mit einem Secret
//   env ensure <datei> <KEY> <bytes> [--replace-weak]
//                                        leeren (oder schwachen) Wert durch ein Secret
//                                        ersetzen
//   env secret <bytes>                   Zufallswert, base64url ohne Padding
//                                        Ausgabe: ein Wort zum Ergebnis; mit --werte am
//                                        Ende dahinter der Stand der Datei und je Wert
//                                        zwei Zeilen, KEY und Wert
//
//   rotation lesen     <datei> <dienst|code-key>
//   rotation beginnen  <datei> <token|key|code-key> <alt> <neu> <jetzt>
//   rotation weiter    <datei> <dienst|code-key> <phase> <jetzt>
//   rotation beenden   <datei> <dienst|code-key>
//                                        Ausgabe: Art Phase alt neu begonnen seit
//
// Werte gehen nie ueber die Kommandozeile: Sie stuende fuer jeden lokalen Benutzer
// in der Prozessliste. Exit 0: erledigt; 1: abgelehnt, Grund auf stdout; 2: Fehler,
// Meldung auf stderr.
// =============================================================================
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export class Fehler extends Error {}
/** Der Zustand laesst den Befehl nicht zu; der Aufrufer meldet den Grund. */
export class Ablehnung extends Error {}

const WINDOWS = process.platform === 'win32';

// ---------------------------------------------------------------------------
// Dateien ganz oder gar nicht schreiben
// ---------------------------------------------------------------------------
/** Eine Datei gilt erst als geschrieben, wenn sie fertig an ihrem Platz steht. */
export function ersetzen(datei: string, inhalt: Buffer, nurNeu = false): boolean {
  // Gleicher Inhalt wird nicht neu geschrieben: `stop` gelingt auch auf voller Platte.
  if (!nurNeu && gleicheDatei(datei, inhalt)) return false;
  const entwurf = `${datei}.tmp.${randomBytes(6).toString('hex')}`;
  try {
    // flush: Kontingente und Netzlaufwerke melden einen Fehler oft erst beim Wegschreiben.
    writeFileSync(entwurf, inhalt, { mode: 0o600, flag: 'wx', flush: true });
    if (!WINDOWS) chmodSync(entwurf, 0o600);
    if (nurNeu) return veroeffentlichen(entwurf, datei);
    renameSync(entwurf, datei);
    return true;
  } finally {
    rmSync(entwurf, { force: true }); // enthaelt sonst (Teile der) Geheimnisse
  }
}

function gleicheDatei(datei: string, inhalt: Buffer): boolean {
  if (!lstatSync(datei, { throwIfNoEntry: false })?.isFile()) return false;
  if (!readFileSync(datei).equals(inhalt)) return false;
  if (WINDOWS) return true;
  try {
    chmodSync(datei, 0o600);
    return true;
  } catch {
    return false; // Datei eines anderen Eigentuemers: doch ersetzen
  }
}

/** link statt rename: Ein gleichzeitiger Aufruf hat die Datei vielleicht schon angelegt. */
function veroeffentlichen(entwurf: string, datei: string): boolean {
  try {
    linkSync(entwurf, datei);
  } catch {
    if (existsSync(datei)) return false;
    renameSync(entwurf, datei); // Dateisystem ohne harte Links oder Link ins Leere
  }
  return true;
}

// ---------------------------------------------------------------------------
// .env
// ---------------------------------------------------------------------------
// Die Datei wird byteweise (latin1) verarbeitet: Sie kann als ANSI gespeichert
// sein, und was der Befehl nicht aendert, bleibt Byte fuer Byte erhalten.
const BOM = '\u00ef\u00bb\u00bf';
const RAND = /^[ \t\v\f\r]+|[ \t\v\f\r]+$/g; // nicht \s: 0xA0 ist Teil von UTF-8-Zeichen wie "à"
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

interface Zuweisung {
  key: string;
  wert: string;
}

/** Eine Zeile wie docker compose: Raender weg, ein Paar Anfuehrungszeichen weg. */
function zuweisung(zeile: string): Zuweisung | null {
  const trenner = zeile.indexOf('=');
  if (trenner < 0) return null;
  const key = zeile.slice(0, trenner).replace(RAND, '');
  if (!NAME.test(key)) return null;
  const wert = zeile.slice(trenner + 1).replace(RAND, '');
  const gepaart = wert.length > 1 && /^(".*"|'.*')$/.test(wert);
  return { key, wert: gepaart ? wert.slice(1, -1) : wert };
}

function envLesen(datei: string): string[] {
  const text = readFileSync(datei, 'latin1');
  const zeilen = (text.startsWith(BOM) ? text.slice(BOM.length) : text).split('\n');
  if (zeilen.at(-1) === '') zeilen.pop();
  return zeilen;
}

/**
 * Der letzte Eintrag gilt, wie bei docker compose. Interne Ablauf-Flags duerfen
 * nie ueber eine gespeicherte .env einen Sicherheitscheck umgehen.
 */
export function envWerte(datei: string): Map<string, string> {
  const werte = new Map<string, string>();
  for (const zeile of envLesen(datei)) {
    const eintrag = zuweisung(zeile);
    if (eintrag && !eintrag.key.startsWith('_TAXTRONIK_INTERNAL_')) {
      werte.set(eintrag.key, eintrag.wert);
    }
  }
  return werte;
}

function pruefeName(key: string | undefined): string {
  if (key === undefined || !NAME.test(key)) {
    throw new Fehler(`Ungueltiger .env-Schluessel: ${key ?? '(fehlt)'}`);
  }
  return key;
}

/** Setzt jede Zeile eines Schluessels woertlich, haengt sonst an; null entfernt sie. */
export function envSetzen(datei: string, werte: ReadonlyMap<string, string | null>): boolean {
  const zeilen = envLesen(datei);
  const cr = zeilen[0]?.endsWith('\r') ? '\r' : '';
  const offen = new Map(werte);
  const neu: string[] = [];
  for (const [key, wert] of werte) {
    pruefeName(key);
    if (/[\r\n]/.test(wert ?? '')) {
      throw new Fehler(`${key}: Wert darf keinen Zeilenumbruch enthalten.`);
    }
  }
  for (const zeile of zeilen) {
    const key = zuweisung(zeile)?.key ?? '';
    const wert = werte.get(key);
    if (wert === undefined) neu.push(zeile);
    else if (wert !== null) neu.push(`${key}=${wert}${zeile.endsWith('\r') ? '\r' : ''}`);
    offen.delete(key);
  }
  for (const [key, wert] of offen) if (wert !== null) neu.push(`${key}=${wert}${cr}`);
  if (neu.length === 0 && zeilen.length === 0) return false;
  return ersetzen(datei, Buffer.from(neu.map((zeile) => `${zeile}\n`).join(''), 'latin1'));
}

/**
 * Erst fertig an ihren Platz: Eine halbe .env gaelte beim naechsten Start als
 * vorhanden. `key` ist fuer SECRET_BOX_KEY: In einer vorhandenen .env darf er
 * nicht neu entstehen, ein spaeterer Lauf holte ihn also nicht nach.
 */
export function envAnlegen(datei: string, vorlage: string, key?: string, bytes?: string): boolean {
  if (existsSync(datei)) return false;
  const entwurf = `${datei}.tmp.${randomBytes(6).toString('hex')}`;
  try {
    ersetzen(entwurf, readFileSync(vorlage));
    if (key !== undefined) envSichern(entwurf, key, bytes);
    return ersetzen(datei, readFileSync(entwurf), true);
  } finally {
    rmSync(entwurf, { force: true });
  }
}

export function geheimnis(bytes: string | undefined): string {
  const laenge = Number(bytes);
  if (!Number.isInteger(laenge) || laenge < 16 || laenge > 128) {
    throw new Fehler(`Ungueltige Laenge: ${bytes ?? '(fehlt)'}`);
  }
  return randomBytes(laenge).toString('base64url');
}

interface Vorgaben {
  values: Record<string, string[]>;
  authSecretPatterns: { source: string; flags: string }[];
}

/** Bekannte Dev-/CI-Defaults, dieselbe Liste wie das Prod-Gate in @taxtronik/config. */
function vorgaben(): Vorgaben {
  const wurzel =
    process.env.BETRIEB_WURZEL ?? join(dirname(fileURLToPath(import.meta.url)), '../..');
  const datei = join(wurzel, 'packages/config/src/dev-default-secrets.json');
  return JSON.parse(readFileSync(datei, 'utf8')) as Vorgaben;
}

/** Ein aelterer Checkout (Rollback) hat die Liste nicht; dort entfaellt der Hinweis. */
function istBekannt(key: string, wert: string): boolean {
  try {
    return istSchwach(key, wert);
  } catch {
    return false;
  }
}

/** Leer, bekannter Dev-/CI-Default oder (AUTH_SECRET) Woerterbuch-/Wiederholungsmuster. */
export function istSchwach(key: string, wert: string): boolean {
  if (!wert) return true;
  const { values, authSecretPatterns } = vorgaben();
  if (values[key]?.includes(wert)) return true;
  return (
    key === 'AUTH_SECRET' &&
    authSecretPatterns.some(({ source, flags }) => new RegExp(source, flags).test(wert))
  );
}

export type Sicherung = 'generated' | 'replaced' | 'weak' | 'kept';

export function envSichern(
  datei: string,
  key: string | undefined,
  bytes: string | undefined,
  schwacheErsetzen = false,
): Sicherung {
  const name = pruefeName(key);
  const wert = envWerte(datei).get(name) ?? '';
  if (wert && !schwacheErsetzen) return istBekannt(name, wert) ? 'weak' : 'kept';
  if (wert && !istSchwach(name, wert)) return 'kept';
  envSetzen(datei, new Map([[name, geheimnis(bytes)]]));
  return wert ? 'replaced' : 'generated';
}

/** Zeilen KEY und Wert im Wechsel; ein halbes Paar ist ein abgebrochener Aufrufer. */
function paare(eingabe: string): Map<string, string> {
  const zeilen = eingabe.split('\n');
  if (zeilen.length < 3 || zeilen.length % 2 === 0 || zeilen.at(-1) !== '') {
    throw new Fehler('set: Eingabe unvollstaendig, nichts geschrieben.');
  }
  const werte = new Map<string, string>();
  for (let i = 0; i + 1 < zeilen.length; i += 2) werte.set(zeilen[i] ?? '', zeilen[i + 1] ?? '');
  return werte;
}

function neueWerte(key: string | undefined): Map<string, string> {
  if (key === undefined) return paare(readFileSync(0, 'latin1'));
  const wert = process.env.BETRIEB_WERT;
  if (wert === undefined) throw new Fehler('set: BETRIEB_WERT fehlt.');
  return new Map([[key, Buffer.from(wert, 'utf8').toString('latin1')]]);
}

/**
 * Erst der Stand, dann die Werte: Eine Aenderung dazwischen faellt dem Aufrufer beim
 * naechsten Vergleich auf. Form wie `TZ=UTC0 stat -Lc '%d:%i:%s:%y'` (env_einlesen).
 */
function standUndWerte(datei: string): string {
  const { dev, ino, size, mtimeNs } = statSync(datei, { bigint: true });
  const zeit = new Date(Number(mtimeNs / 1_000_000n)).toISOString().slice(0, 19).replace('T', ' ');
  const bruchteil = String(mtimeNs % 1_000_000_000n).padStart(9, '0');
  const stand = `${dev}:${ino}:${size}:${zeit}.${bruchteil} +0000`;
  return [stand, ...[...envWerte(datei)].flat()].join('\n');
}

function envBefehl(befehl: string | undefined, args: string[]): string {
  if (args.at(-1) !== '--werte') return envErgebnis(befehl, args);
  const ergebnis = envErgebnis(befehl, args.slice(0, -1));
  return `${ergebnis} ${standUndWerte(args[0] ?? '')}`;
}

function envErgebnis(befehl: string | undefined, args: string[]): string {
  const [datei, key, bytes, option, zuviel] = args;
  if (befehl === 'secret') return geheimnis(datei);
  if (!datei) throw new Fehler('env: Datei fehlt.');
  const stand = (geaendert: boolean) => (geaendert ? 'changed' : 'unchanged');
  switch (befehl) {
    case 'lesen':
      envLesen(datei);
      return 'gelesen';
    case 'get':
      return (existsSync(datei) && envWerte(datei).get(pruefeName(key))) || '';
    case 'set':
      return stand(envSetzen(datei, neueWerte(key)));
    case 'unset':
      return stand(envSetzen(datei, new Map([[pruefeName(key), null]])));
    case 'create':
      if (!key) throw new Fehler('create: Vorlage fehlt.');
      return envAnlegen(datei, key, bytes, option) ? 'created' : 'exists';
    case 'ensure':
      if (zuviel !== undefined || (option !== undefined && option !== '--replace-weak')) {
        throw new Fehler(`ensure: unbekannte Option ${zuviel ?? option}`);
      }
      return envSichern(datei, key, bytes, option !== undefined);
    default:
      throw new Fehler(`Unbekannter Befehl: env ${befehl ?? '(fehlt)'}`);
  }
}

// ---------------------------------------------------------------------------
// Rotation mit Ueberlappung
// ---------------------------------------------------------------------------
// Zustandsdatei ohne Geheimnisse (0600). Zustaende und Uebergaenge:
//
//   Token/Schluessel eines Dienstes:  prepared -> published -> switched -> beendet
//   Code-Schluessel des Tax-CMS:      prepared -> published -> beendet
//
//   prepared  : neuer Wert erzeugt, noch nicht veroeffentlicht
//   published : die API akzeptiert alt und neu
//   switched  : app/worker nutzen neu; alt wird nach der Wartezeit entfernt
//
// Der letzte Zustand traegt den Zeitpunkt, ab dem die Wartezeit laeuft.
// Token und Schluessel gehoeren einem Aufrufer des Dienstes. Die Datei nennt nur
// das Portal: Ohne Angabe ist es die Kanzlei, so auch in jedem Zustand aus der
// Zeit, als es nur ihren Zugang gab.
// `beginnen` ist auch aus prepared erlaubt: Dort ist noch nichts veroeffentlicht.
interface Kennungen {
  alt: string;
  neu: string;
  begonnen: string;
}
export type Aufrufer = 'kanzlei' | 'portal';
type DienstRotation = Kennungen & { art: 'token' | 'key'; aufrufer: Aufrufer } & (
    { phase: 'prepared' | 'published' } | { phase: 'switched'; seit: string }
  );
type CodeRotation = Kennungen & { art: 'code-key' } & (
    { phase: 'prepared' } | { phase: 'published'; seit: string }
  );
export type Rotation = DienstRotation | CodeRotation;
type Familie = 'dienst' | 'code-key';

const ZEITFELD = { dienst: 'switched_at_epoch', 'code-key': 'published_at_epoch' } as const;
const KENNUNG = {
  dienst: /^(tok:[0-9a-f]{16}|[A-Za-z0-9._-]{1,64})$/,
  'code-key': /^csk:[0-9a-f]{16}$/,
} as const;
const EPOCHE = /^[0-9]{10}$/;
const istAufrufer = (wert: string): wert is Aufrufer => wert === 'kanzlei' || wert === 'portal';

const familieVon = (art: Rotation['art']): Familie => (art === 'code-key' ? 'code-key' : 'dienst');

function pruefeFamilie(wert: string | undefined): Familie {
  if (wert !== 'dienst' && wert !== 'code-key')
    throw new Fehler(`rotation: ${wert ?? 'Art fehlt'}`);
  return wert;
}

export function rotationWeiter(stand: Rotation, jetzt: string): Rotation {
  if (stand.art === 'code-key') {
    if (stand.phase === 'prepared') return { ...stand, phase: 'published', seit: jetzt };
  } else if (stand.phase === 'prepared') {
    return { ...stand, phase: 'published' };
  } else if (stand.phase === 'published') {
    return { ...stand, phase: 'switched', seit: jetzt };
  }
  throw new Ablehnung(`Rotation ist schon in der letzten Phase (${stand.phase})`);
}

const seit = (stand: Rotation): string => ('seit' in stand ? stand.seit : '');
const aufrufer = (stand: Rotation): string => ('aufrufer' in stand ? stand.aufrufer : '-');

function rotationText(stand: Rotation): string {
  return [
    'format=1',
    `kind=${stand.art}`,
    ...(aufrufer(stand) === 'portal' ? ['caller=portal'] : []),
    `phase=${stand.phase}`,
    `old_id=${stand.alt}`,
    `new_id=${stand.neu}`,
    `created_at_epoch=${stand.begonnen}`,
    `${ZEITFELD[familieVon(stand.art)]}=${seit(stand)}`,
    '',
  ].join('\n');
}

/** Jedes Feld genau einmal: Bei einer beschaedigten Datei nicht raten. */
function rotationFelder(datei: string, familie: Familie): Map<string, string> {
  const angaben = lstatSync(datei, { throwIfNoEntry: false });
  if (!angaben?.isFile()) throw new Ablehnung('keine regulaere Datei');
  if ((angaben.mode & 0o7777) !== 0o600 || angaben.uid !== process.getuid?.()) {
    throw new Ablehnung('muss dem Operator gehoeren und Modus 0600 haben');
  }
  const zeilen = readFileSync(datei, 'latin1').split('\n');
  const felder = new Map<string, string>();
  for (const feld of [
    'format',
    'kind',
    'phase',
    'old_id',
    'new_id',
    'created_at_epoch',
    ZEITFELD[familie],
  ]) {
    const treffer = zeilen.filter((zeile) => zeile.startsWith(`${feld}=`));
    if (treffer.length !== 1) throw new Ablehnung(`beschaedigt (${feld})`);
    felder.set(feld, (treffer[0] ?? '').slice(feld.length + 1));
  }
  const rufer = zeilen.filter((zeile) => zeile.startsWith('caller='));
  if (rufer.length > 1) throw new Ablehnung('beschaedigt (caller)');
  felder.set('caller', rufer[0]?.slice('caller='.length) ?? 'kanzlei');
  return felder;
}

function rotationAusFeldern(felder: Map<string, string>, familie: Familie): Rotation | null {
  const wert = (feld: string) => felder.get(feld) ?? '';
  const basis = { alt: wert('old_id'), neu: wert('new_id'), begonnen: wert('created_at_epoch') };
  const zeit = wert(ZEITFELD[familie]);
  const [art, phase] = [wert('kind'), wert('phase')];
  if (wert('format') !== '1' || !kennungenGueltig(basis, familie)) return null;
  if (zeit !== '' && !EPOCHE.test(zeit)) return null;
  if (familie === 'code-key') {
    if (art !== 'code-key') return null;
    if (phase === 'prepared') return { ...basis, art, phase };
    return phase === 'published' && zeit ? { ...basis, art, phase, seit: zeit } : null;
  }
  const rufer = wert('caller');
  if ((art !== 'token' && art !== 'key') || !istAufrufer(rufer)) return null;
  const dienst = { ...basis, art, aufrufer: rufer } as const;
  if (phase === 'prepared' || phase === 'published') return { ...dienst, phase };
  return phase === 'switched' && zeit ? { ...dienst, phase, seit: zeit } : null;
}

function kennungenGueltig({ alt, neu, begonnen }: Kennungen, familie: Familie): boolean {
  const muster = KENNUNG[familie];
  return muster.test(alt) && muster.test(neu) && alt !== neu && EPOCHE.test(begonnen);
}

export function rotationLesen(datei: string, familie: Familie): Rotation {
  const stand = rotationAusFeldern(rotationFelder(datei, familie), familie);
  if (!stand) throw new Ablehnung('ungueltig');
  return stand;
}

function rotationSpeichern(datei: string, stand: Rotation, nurNeu = false): Rotation {
  if (!ersetzen(datei, Buffer.from(rotationText(stand), 'latin1'), nurNeu) && nurNeu) {
    throw new Ablehnung('von einem anderen Aufruf gerade begonnen');
  }
  return stand;
}

export function rotationBeginnen(datei: string, args: (string | undefined)[]): Rotation {
  const [art, alt = '', neu = '', begonnen = '', rufer = 'kanzlei'] = args;
  if (art !== 'token' && art !== 'key' && art !== 'code-key') {
    throw new Fehler(`rotation: unbekannte Art ${art ?? '(fehlt)'}`);
  }
  const familie = familieVon(art);
  if (!kennungenGueltig({ alt, neu, begonnen }, familie)) {
    throw new Fehler('rotation: Kennungen oder Zeitpunkt ungueltig.');
  }
  if (!istAufrufer(rufer)) throw new Fehler('rotation: unbekannter Aufrufer.');
  const basis = { alt, neu, begonnen, phase: 'prepared' } as const;
  const stand: Rotation =
    art === 'code-key' ? { ...basis, art } : { ...basis, art, aufrufer: rufer };
  if (!lstatSync(datei, { throwIfNoEntry: false })) return rotationSpeichern(datei, stand, true);
  const bisher = rotationLesen(datei, familie);
  if (bisher.phase !== 'prepared')
    throw new Ablehnung(`noch nicht abgeschlossen (Phase ${bisher.phase})`);
  if (aufrufer(bisher) !== aufrufer(stand)) {
    throw new Ablehnung(`fuer einen anderen Aufrufer vorbereitet (${aufrufer(bisher)})`);
  }
  return rotationSpeichern(datei, stand);
}

function rotationBeenden(datei: string, familie: Familie): Rotation {
  const stand = rotationLesen(datei, familie);
  if (!('seit' in stand)) throw new Ablehnung(`noch nicht abgeschlossen (Phase ${stand.phase})`);
  rmSync(datei);
  return stand;
}

function rotationBefehl(befehl: string | undefined, args: string[]): string {
  const [datei, ...rest] = args;
  if (!datei) throw new Fehler('rotation: Datei fehlt.');
  const ausgabe = (stand: Rotation) =>
    [
      stand.art,
      stand.phase,
      stand.alt,
      stand.neu,
      stand.begonnen,
      aufrufer(stand),
      seit(stand),
    ].join(' ');
  if (befehl === 'beginnen') return ausgabe(rotationBeginnen(datei, rest));
  const familie = pruefeFamilie(rest[0]);
  switch (befehl) {
    case 'lesen':
      return ausgabe(rotationLesen(datei, familie));
    case 'beenden':
      return ausgabe(rotationBeenden(datei, familie));
    case 'weiter': {
      const [, phase, jetzt = ''] = rest;
      if (!EPOCHE.test(jetzt)) throw new Fehler('rotation: Zeitpunkt ungueltig.');
      const naechster = rotationWeiter(rotationLesen(datei, familie), jetzt);
      // Der Aufrufer nennt die erwartete Phase: Ein zweiter Lauf hat vielleicht schon geschaltet.
      if (naechster.phase !== phase)
        throw new Ablehnung(`Phase ${phase} folgt nicht auf den Stand der Datei`);
      return ausgabe(rotationSpeichern(datei, naechster));
    }
    default:
      throw new Fehler(`Unbekannter Befehl: rotation ${befehl ?? '(fehlt)'}`);
  }
}

// ---------------------------------------------------------------------------
// Aufruf
// ---------------------------------------------------------------------------
export function ausfuehren(argv: string[]): string {
  const [bereich, befehl, ...args] = argv;
  if (bereich === 'env') return envBefehl(befehl, args);
  if (bereich === 'rotation') return rotationBefehl(befehl, args);
  throw new Fehler(`Unbekannter Bereich: ${bereich ?? '(fehlt)'}`);
}

function grund(fehler: unknown): string {
  return fehler instanceof Error ? fehler.message : String(fehler);
}

if (import.meta.main) {
  // Strg-C, kill und ein geschlossenes Terminal wirken erst nach dem Schreiben:
  // Handler laufen in Node nur zwischen den Schritten, und jeder Befehl ist einer.
  // Danach endet der Prozess an demselben Signal, sonst liefe der Aufrufer weiter.
  let signal: NodeJS.Signals | undefined;
  const merken = (name: NodeJS.Signals) => {
    signal ??= name;
  };
  const signale: NodeJS.Signals[] = ['SIGHUP', 'SIGINT', 'SIGTERM'];
  for (const name of signale) process.on(name, merken);
  try {
    const text = ausfuehren(process.argv.slice(2));
    if (text) process.stdout.write(Buffer.from(`${text}\n`, 'latin1'));
  } catch (fehler) {
    process.exitCode = fehler instanceof Ablehnung ? 1 : 2;
    if (fehler instanceof Ablehnung) process.stdout.write(`${fehler.message}\n`);
    else process.stderr.write(`betrieb: ${grund(fehler)}\n`);
  }
  await new Promise((fertig) => setImmediate(fertig));
  for (const name of signale) process.off(name, merken);
  if (signal) process.kill(process.pid, signal);
}
