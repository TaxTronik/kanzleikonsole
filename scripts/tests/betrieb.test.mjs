import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { envSetzen, envSichern, envWerte, geheimnis, istSchwach } from '../ops/betrieb.mts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const TOOL = join(ROOT, 'scripts/ops/betrieb.mts');
const WINDOWS = process.platform === 'win32';
const nurUnix = { skip: WINDOWS };
const DEFAULTS = JSON.parse(
  readFileSync(join(ROOT, 'packages/config/src/dev-default-secrets.json'), 'utf8'),
);
const dir = mkdtempSync(join(tmpdir(), 'betrieb-test-'));
after(() => rmSync(dir, { recursive: true, force: true }));

let counter = 0;
function datei(inhalt, encoding = 'utf8') {
  const file = join(dir, `fall-${counter++}`);
  if (inhalt !== undefined) writeFileSync(file, inhalt, encoding);
  return file;
}

const reste = () => readdirSync(dir).filter((name) => name.includes('.tmp.'));

function cli(args, { wert, input = '', knoten = [] } = {}) {
  const env = { ...process.env };
  delete env.BETRIEB_WERT;
  if (wert !== undefined) env.BETRIEB_WERT = wert;
  return spawnSync(process.execPath, [...knoten, TOOL, ...args], { encoding: 'utf8', env, input });
}

// Wie ./taxtronik: ops-lib.sh laden, ENVFILE setzen, Funktionen aufrufen.
function bash(code, ...args) {
  return spawnSync('bash', ['-c', `source "$1/scripts/ops-lib.sh"; ${code}`, '-', ROOT, ...args], {
    encoding: 'utf8',
  });
}

const setzen = (file, key, wert) => envSetzen(file, new Map([[key, wert]]));
const wertVon = (file, key) => envWerte(file).get(key) ?? '';

// ---------------------------------------------------------------------------
// .env
// ---------------------------------------------------------------------------
const TRICKY = [
  'a|b&c\\d/e',
  'p$1$$&{x}',
  'with "quotes" and \'single\'',
  '=lead=eq=',
  'Straße C:\\Ü\\ à',
  'wert # kein Kommentar',
];

test('set schreibt Werte woertlich, load_env und get_env lesen sie ebenso', nurUnix, () => {
  for (const wert of TRICKY) {
    const direkt = datei('A=1\nKEY=old\nB=2\n');
    assert.equal(cli(['env', 'set', direkt, 'KEY'], { wert }).stdout, 'changed\n');
    assert.equal(readFileSync(direkt, 'utf8'), `A=1\nKEY=${wert}\nB=2\n`);
    assert.equal(cli(['env', 'get', direkt, 'KEY']).stdout, `${wert}\n`);
    const shell = datei('A=1\nKEY=old\nB=2\n');
    const lauf = bash(
      'ENVFILE="$2"; set_env KEY "$3"; get_env KEY; load_env; printf "%s\\n" "$KEY"',
      shell,
      wert,
    );
    assert.equal(lauf.status, 0, lauf.stderr);
    assert.equal(lauf.stdout, `${wert}\n${wert}\n`);
    assert.deepEqual(readFileSync(shell), readFileSync(direkt));
  }
});

// Eine Regel fuer jeden Leser. Frueher nahm get_env die erste Zeile samt
// Leerzeichen und CR, load_env die letzte ohne beides.
test(
  'gelesen wird wie bei docker compose: letzter Eintrag, ohne Rand und Anfuehrungszeichen',
  nurUnix,
  () => {
    const file = datei(
      Buffer.concat([
        Buffer.from('\ufeffERSTE=1\r\n# KOMMENTAR=x\n  # AUCH=x\nohne Gleichheitszeichen\n'),
        Buffer.from(
          'DOPPELT=alt\nDOPPELT=neu\n RAND = innen aussen \t\n"KEIN NAME"=x\n1ZIFFER=x\n',
        ),
        Buffer.from(
          'ZITAT="a b"\nEINFACH=\'c d\'\nHALB="offen\nLEER=\nCR=wert\r\nENDE=voil\u00e0\n',
        ),
        Buffer.from('ANSI=B\xfc\n', 'latin1'),
        Buffer.from('_TAXTRONIK_INTERNAL_FREIGABE=1\nLETZTE=ohne Umbruch'),
      ]),
    );
    const soll = {
      ERSTE: '1',
      DOPPELT: 'neu',
      RAND: 'innen aussen',
      ZITAT: 'a b',
      EINFACH: 'c d',
      HALB: '"offen',
      LEER: '',
      CR: 'wert',
      ENDE: Buffer.from('voil\u00e0').toString('latin1'),
      ANSI: 'B\xfc',
      LETZTE: 'ohne Umbruch',
    };
    assert.deepEqual(Object.fromEntries(envWerte(file)), soll);
    const lauf = spawnSync(
      'bash',
      [
        '-c',
        'source "$1/scripts/ops-lib.sh"; ENVFILE="$2"; shift 2; load_env; ' +
          'for k in "$@"; do printf "%s\\n%s\\n" "${!k}" "$(get_env "$k")"; done',
        '-',
        ROOT,
        file,
        ...Object.keys(soll),
      ],
      { encoding: 'latin1' },
    );
    assert.equal(lauf.status, 0, lauf.stderr);
    assert.equal(
      lauf.stdout,
      Object.values(soll)
        .map((wert) => `${wert}\n${wert}\n`)
        .join(''),
    );
  },
);

test('set ersetzt jede Zeile des Schluessels, haengt sonst an und behaelt CRLF', () => {
  const doppelt = datei('KEY=a\nKEYX=keep\n KEY = b\n');
  setzen(doppelt, 'KEY', 'new');
  assert.equal(readFileSync(doppelt, 'utf8'), 'KEY=new\nKEYX=keep\nKEY=new\n');

  const ohneUmbruch = datei('A=1');
  setzen(ohneUmbruch, 'NEW', 'v');
  assert.equal(readFileSync(ohneUmbruch, 'utf8'), 'A=1\nNEW=v\n');

  const crlf = datei('\ufeffA=1\r\nKEY=old\r\n');
  setzen(crlf, 'KEY', 'x');
  setzen(crlf, 'ADDED', 'y');
  assert.equal(readFileSync(crlf, 'utf8'), 'A=1\r\nKEY=x\r\nADDED=y\r\n');
  assert.equal(setzen(crlf, 'KEY', 'x'), false);
});

test('set aendert nur eine vorhandene Datei und setzt 0600', nurUnix, () => {
  const fehlt = datei();
  assert.throws(() => setzen(fehlt, 'KEY', 'v'), /ENOENT/);
  assert.equal(existsSync(fehlt), false);
  const offen = datei('KEY=v\n');
  chmodSync(offen, 0o644);
  setzen(offen, 'KEY', 'w');
  assert.equal(statSync(offen).mode & 0o777, 0o600);
});

test('unset entfernt alle Zeilen des Schluessels', () => {
  const file = datei('KEY=a\nKEEP=1\nKEY=b\n');
  assert.equal(setzen(file, 'KEY', null), true);
  assert.equal(readFileSync(file, 'utf8'), 'KEEP=1\n');
  assert.equal(setzen(file, 'KEY', null), false);
});

test('secret liefert base64url ohne Padding', () => {
  assert.match(geheimnis(32), /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(geheimnis(32), geheimnis(32));
  assert.match(cli(['env', 'secret', '24']).stdout, /^[A-Za-z0-9_-]{32}\n$/);
  assert.equal(cli(['env', 'secret', '8']).status, 2);
});

test('schwach ist jeder Default aus @taxtronik/config und das AUTH_SECRET-Muster', () => {
  for (const [key, values] of Object.entries(DEFAULTS.values)) {
    for (const value of values) assert.equal(istSchwach(key, value), true, `${key}=${value}`);
  }
  assert.equal(istSchwach('AUTH_SECRET', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), true);
  assert.equal(istSchwach('AUTH_SECRET', 'Password1234password1234password'), true);
  assert.equal(istSchwach('POSTGRES_PASSWORD', ''), true);
  assert.equal(istSchwach('AUTH_SECRET', geheimnis(32)), false);
  // Muster gelten nur fuer AUTH_SECRET, wie im Prod-Gate.
  assert.equal(istSchwach('N8N_HMAC_SECRET', 'password-with-more-than-thirty-two-chars'), false);
});

test('ensure erzeugt leere Secrets und ersetzt schwache nur auf Anforderung', () => {
  const schwach = 'dev-only-hmac-secret-min-32-chars-long-xxx';
  const file = datei(`AUTH_SECRET=\nN8N_HMAC_SECRET=${schwach}\n`);
  assert.equal(envSichern(file, 'AUTH_SECRET', 32), 'generated');
  const erzeugt = wertVon(file, 'AUTH_SECRET');
  assert.match(erzeugt, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(envSichern(file, 'AUTH_SECRET', 32, true), 'kept');
  assert.equal(wertVon(file, 'AUTH_SECRET'), erzeugt);

  assert.equal(envSichern(file, 'N8N_HMAC_SECRET', 32), 'weak');
  assert.equal(wertVon(file, 'N8N_HMAC_SECRET'), schwach);
  assert.equal(envSichern(file, 'N8N_HMAC_SECRET', 32, true), 'replaced');
  assert.equal(istSchwach('N8N_HMAC_SECRET', wertVon(file, 'N8N_HMAC_SECRET')), false);

  assert.equal(envSichern(file, 'MISSING_KEY', 24), 'generated');
  assert.match(wertVon(file, 'MISSING_KEY'), /^[A-Za-z0-9_-]{32}$/);
});

test('Aufruf: Werte nur ueber BETRIEB_WERT oder stdin, Fehler mit Exit 2', () => {
  const file = datei('KEY=old\n');
  assert.equal(cli(['env', 'set', file, 'KEY']).status, 2);
  assert.equal(cli(['env', 'set', file, 'KEY'], { wert: 'a\nINJECTED=1' }).status, 2);
  // Ein abgebrochener Aufrufer liefert ein halbes Paar oder keinen Umbruch am Ende.
  for (const input of ['', 'KEY\n', 'KEY\nneu', 'KEY\nneu\nB\n', 'bad key\nneu\n']) {
    assert.equal(cli(['env', 'set', file], { input }).status, 2, JSON.stringify(input));
  }
  assert.equal(readFileSync(file, 'utf8'), 'KEY=old\n');
  assert.equal(cli(['env', 'set', file], { input: 'KEY\np|$1&\nB\n\n' }).stdout, 'changed\n');
  assert.equal(readFileSync(file, 'utf8'), 'KEY=p|$1&\nB=\n');
  assert.equal(cli(['env', 'get', file, 'ABSENT']).stdout, '');
  assert.equal(cli(['env', 'ensure', file, 'NEW', '32']).stdout, 'generated\n');
  assert.equal(cli(['env', 'ensure', file, 'NEW', '32', '--force']).status, 2);
  assert.equal(cli(['env', 'get', file, 'bad key']).status, 2);
  assert.equal(cli(['env', 'nope', file]).status, 2);
  assert.equal(cli(['nope']).status, 2);
});

test('create legt eine fehlende .env aus der Vorlage an und laesst eine vorhandene stehen', () => {
  const vorlage = datei('# Umlaut ü\r\nKEY=\r\n');
  const file = datei();
  assert.equal(cli(['env', 'create', file, vorlage]).stdout, 'created\n');
  assert.deepEqual(readFileSync(file), readFileSync(vorlage));
  if (!WINDOWS) assert.equal(statSync(file).mode & 0o777, 0o600);
  setzen(file, 'KEY', 'eigener-wert');
  assert.equal(cli(['env', 'create', file, vorlage]).stdout, 'exists\n');
  assert.equal(wertVon(file, 'KEY'), 'eigener-wert');
  const fehlt = datei();
  assert.equal(cli(['env', 'create', fehlt, join(dir, 'keine-vorlage')]).status, 2);
  assert.equal(existsSync(fehlt), false);
});

// SECRET_BOX_KEY darf in einer vorhandenen .env nicht neu entstehen. Ein Setup,
// das zwischen Anlegen und Erzeugen abbrach, holte ihn deshalb nie nach.
test('create setzt ein Secret mit der neuen Datei zusammen ein', () => {
  const vorlage = datei('A=1\nSECRET_BOX_KEY=\nB=2\n');
  const file = datei();
  assert.equal(cli(['env', 'create', file, vorlage, 'SECRET_BOX_KEY', '32']).stdout, 'created\n');
  assert.match(readFileSync(file, 'utf8'), /^A=1\nSECRET_BOX_KEY=[A-Za-z0-9_-]{43}\nB=2\n$/);
  if (!WINDOWS) assert.equal(statSync(file).mode & 0o777, 0o600);
  const vorhanden = datei('SECRET_BOX_KEY=\n');
  assert.equal(
    cli(['env', 'create', vorhanden, vorlage, 'SECRET_BOX_KEY', '32']).stdout,
    'exists\n',
  );
  assert.equal(readFileSync(vorhanden, 'utf8'), 'SECRET_BOX_KEY=\n');
  const gescheitert = datei();
  assert.equal(cli(['env', 'create', gescheitert, vorlage, 'SECRET_BOX_KEY', '1']).status, 2);
  assert.equal(existsSync(gescheitert), false);
  assert.deepEqual(reste(), []);
});

// `link` meldet auch einen Link ins Leere als vorhanden. Das Setup fuellte danach
// eine .env ohne Vorlagenwerte.
test('create ersetzt eine .env, die nur ein Link ins Leere ist', nurUnix, () => {
  const vorlage = datei('A=1\nSECRET_BOX_KEY=\n');
  const file = datei();
  symlinkSync(join(dir, 'nirgends', '.env'), file);
  assert.equal(cli(['env', 'create', file, vorlage, 'SECRET_BOX_KEY', '32']).stdout, 'created\n');
  assert.match(readFileSync(file, 'utf8'), /^A=1\nSECRET_BOX_KEY=[A-Za-z0-9_-]{43}\n$/);
});

// Die Vorlage ist eine Pipe: `create` hat die fehlende .env schon festgestellt
// und wartet auf den Inhalt, waehrend ein zweites Setup die .env anlegt.
test('create ersetzt keine .env, die ein gleichzeitiges Setup angelegt hat', nurUnix, async () => {
  const vorlage = datei();
  const file = datei();
  assert.equal(spawnSync('mkfifo', [vorlage]).status, 0);
  const child = spawn(process.execPath, [TOOL, 'env', 'create', file, vorlage]);
  let output = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => (output += chunk));
  const ende = new Promise((done) => child.on('close', done));
  // Das Oeffnen zum Schreiben wartet auf den Leser, also auf die Pruefung davor.
  const pipe = openSync(vorlage, 'w');
  writeFileSync(file, 'AUTH_SECRET=vom-anderen-setup\n');
  writeSync(pipe, 'AUTH_SECRET=\n');
  closeSync(pipe);
  assert.equal(await ende, 0);
  assert.equal(output, 'exists\n');
  assert.equal(readFileSync(file, 'utf8'), 'AUTH_SECRET=vom-anderen-setup\n');
});

// Eine halb kopierte .env gaelte beim naechsten Start als vorhanden.
test('Setup- und Startskripte legen die .env nur ueber create an', () => {
  for (const script of [
    'setup.sh',
    'setup.ps1',
    'win/Start-TaxTronik.ps1',
    'win/Start-SignalDev.ps1',
  ]) {
    const quelle = readFileSync(join(ROOT, 'scripts', script), 'utf8');
    assert.match(
      quelle,
      /(?:betrieb\.mts env|Invoke-EnvTool) create .*\.env\.example\S* SECRET_BOX_KEY 32/,
      script,
    );
    assert.doesNotMatch(quelle, /(?:\bcp|Copy-Item)\b.*\.env\.example/, script);
  }
});

// Jeder Aufruf liest die ganze .env und schreibt sie neu. Ohne Sperre gewann der
// letzte, und die Werte der anderen waren weg.
test('gleichzeitige set_env verlieren keinen Wert', nurUnix, () => {
  const file = datei('START=1\n');
  const lauf = bash(
    'ENVFILE="$2"; pids=(); for i in {1..12}; do set_env "WERT_$i" "$i" & pids+=($!); done; ' +
      'for pid in "${pids[@]}"; do wait "$pid"; done',
    file,
  );
  assert.equal(lauf.status, 0, lauf.stderr);
  const soll = { START: '1' };
  for (let i = 1; i <= 12; i++) soll[`WERT_${i}`] = String(i);
  assert.deepEqual(
    Object.fromEntries([...envWerte(file)].sort()),
    Object.fromEntries(Object.entries(soll).sort()),
  );
  assert.deepEqual(reste(), []);
});

// Ein laufender rollback hat schon auf einen Stand ohne betrieb.mts gewechselt.
test('die .env bleibt nach einem Wechsel des Checkouts les- und schreibbar', nurUnix, () => {
  const file = datei('KEY=alt\nAUTH_SECRET=vorhanden\n');
  const lauf = bash(
    'ROOT="$3"; ENVFILE="$2"; set_env KEY neu; ensure_secret AUTH_SECRET 32; get_env KEY',
    file,
    join(dir, 'aelterer-stand'),
  );
  assert.equal(lauf.status, 0, lauf.stderr);
  assert.equal(lauf.stdout, 'neu\n');
  assert.equal(readFileSync(file, 'utf8'), 'KEY=neu\nAUTH_SECRET=vorhanden\n');
});

// Jeder Start von Node kostet rund 0,1 s, und deploy liest Dutzende Werte.
test('die Shell liest die .env nur nach einer Aenderung neu', nurUnix, () => {
  const file = datei('A=alt\n');
  const starts = datei('');
  const lauf = bash(
    'ENVFILE="$2" zaehler="$3"; node() { printf x >>"$zaehler"; command node "$@"; }; ' +
      'set_env A 1 B 2; load_env; ensure_secret C 32; printf "%s%s%s " "$(get_env A)" "$(get_env B)" "$A"; ' +
      'printf "A=3\\n" >>"$ENVFILE"; env_einlesen; printf "%s%s" "$(get_env A)" "$(get_env B)"',
    file,
    starts,
  );
  assert.equal(lauf.status, 0, lauf.stderr);
  assert.match(lauf.stdout, /121 32$/m);
  assert.equal(readFileSync(starts, 'utf8'), 'xxx');
});

test('ohne passendes Node nennt die CLI die noetige Version', nurUnix, () => {
  const file = datei('KEY=1\n');
  const lauf = bash('node() { return 9; }; ENVFILE="$2"; load_env; echo weiter', file);
  assert.notEqual(lauf.status, 0);
  assert.match(lauf.stderr, /braucht Node\.js >=24\.11\.0 <25/);
  assert.doesNotMatch(lauf.stdout, /weiter/);
});

test('betrieb.mts laeuft ohne installierte Pakete und ohne Warnung', () => {
  const quelle = readFileSync(TOOL, 'utf8');
  for (const [, modul] of quelle.matchAll(/from '([^']+)'/g)) assert.match(modul, /^node:/);
  assert.equal(cli(['env', 'secret', '32']).stderr, '');
});

// ---------------------------------------------------------------------------
// Rotation
// ---------------------------------------------------------------------------
const [ALT, NEU, NEUER] = ['tok:1111111111111111', 'tok:2222222222222222', 'tok:3333333333333333'];
const JETZT = '1700000000';
const SPAETER = '1700000300';

/** Datei im Format, das auch aeltere Staende lesen und geschrieben haben. */
function zustand(art, phase, { alt = ALT, neu = NEU, seit = '' } = {}) {
  const feld = art === 'code-key' ? 'published_at_epoch' : 'switched_at_epoch';
  return (
    `format=1\nkind=${art}\nphase=${phase}\nold_id=${alt}\nnew_id=${neu}\n` +
    `created_at_epoch=${JETZT}\n${feld}=${seit}\n`
  );
}

const code = { alt: 'csk:1111111111111111', neu: 'csk:2222222222222222' };
const privat = (inhalt) => {
  const file = datei(inhalt);
  if (inhalt !== undefined) chmodSync(file, 0o600);
  return file;
};
const rotation = (...args) => cli(['rotation', ...args]);

test(
  'Rotation durchlaeuft prepared, published, switched im bisherigen Dateiformat',
  nurUnix,
  () => {
    const file = privat();
    assert.equal(
      rotation('beginnen', file, 'token', ALT, NEU, JETZT).stdout,
      `token prepared ${ALT} ${NEU} ${JETZT} kanzlei \n`,
    );
    assert.equal(readFileSync(file, 'utf8'), zustand('token', 'prepared'));
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(rotation('weiter', file, 'dienst', 'published', SPAETER).status, 0);
    assert.equal(readFileSync(file, 'utf8'), zustand('token', 'published'));
    assert.equal(
      rotation('weiter', file, 'dienst', 'switched', SPAETER).stdout,
      `token switched ${ALT} ${NEU} ${JETZT} kanzlei ${SPAETER}\n`,
    );
    assert.equal(readFileSync(file, 'utf8'), zustand('token', 'switched', { seit: SPAETER }));
    assert.equal(rotation('beenden', file, 'dienst').status, 0);
    assert.equal(existsSync(file), false);
  },
);

test('eine Rotation gehoert einem Aufrufer, ohne Angabe der Kanzlei', nurUnix, () => {
  const portal = (phase, seit) =>
    zustand('key', phase, { alt: 'a', neu: 'b', seit }).replace(
      'kind=key\n',
      'kind=key\ncaller=portal\n',
    );
  const file = privat();
  assert.equal(
    rotation('beginnen', file, 'key', 'a', 'b', JETZT, 'portal').stdout,
    `key prepared a b ${JETZT} portal \n`,
  );
  assert.equal(readFileSync(file, 'utf8'), portal('prepared'));
  assert.equal(rotation('weiter', file, 'dienst', 'published', SPAETER).status, 0);
  assert.equal(
    rotation('weiter', file, 'dienst', 'switched', SPAETER).stdout,
    `key switched a b ${JETZT} portal ${SPAETER}\n`,
  );
  assert.equal(readFileSync(file, 'utf8'), portal('switched', SPAETER));

  // Ein Zustand aus der Zeit vor dem Portalzugang gehoert der Kanzlei.
  assert.equal(
    rotation('lesen', privat(zustand('token', 'published')), 'dienst').stdout,
    `token published ${ALT} ${NEU} ${JETZT} kanzlei \n`,
  );

  const vorbereitet = privat(portal('prepared'));
  const fremd = rotation('beginnen', vorbereitet, 'key', 'a', 'b', JETZT);
  assert.equal(fremd.status, 1);
  assert.equal(fremd.stdout, 'fuer einen anderen Aufrufer vorbereitet (portal)\n');
  assert.equal(readFileSync(vorbereitet, 'utf8'), portal('prepared'));

  assert.equal(rotation('beginnen', privat(), 'key', 'a', 'b', JETZT, 'taxpilot').status, 2);
  const unbekannt = portal('prepared').replace('caller=portal', 'caller=taxpilot');
  assert.equal(rotation('lesen', privat(unbekannt), 'dienst').stdout, 'ungueltig\n');
  const doppelt = `${portal('prepared')}caller=kanzlei\n`;
  assert.equal(rotation('lesen', privat(doppelt), 'dienst').stdout, 'beschaedigt (caller)\n');
});

test('der Code-Schluessel wartet schon ab published', nurUnix, () => {
  const file = privat();
  assert.equal(rotation('beginnen', file, 'code-key', code.alt, code.neu, JETZT).status, 0);
  assert.equal(readFileSync(file, 'utf8'), zustand('code-key', 'prepared', code));
  assert.equal(rotation('weiter', file, 'code-key', 'published', SPAETER).status, 0);
  assert.equal(
    readFileSync(file, 'utf8'),
    zustand('code-key', 'published', { ...code, seit: SPAETER }),
  );
  assert.equal(rotation('beenden', file, 'code-key').status, 0);
});

test('jeder andere Uebergang wird abgelehnt und laesst die Datei stehen', nurUnix, () => {
  const faelle = [
    [zustand('token', 'prepared'), ['weiter', 'dienst', 'switched', SPAETER]],
    [zustand('token', 'prepared'), ['beenden', 'dienst']],
    [zustand('token', 'published'), ['weiter', 'dienst', 'published', SPAETER]],
    [zustand('token', 'published'), ['beenden', 'dienst']],
    [zustand('token', 'published'), ['beginnen', 'token', ALT, NEUER, SPAETER]],
    [zustand('key', 'switched', { seit: JETZT }), ['weiter', 'dienst', 'switched', SPAETER]],
    [zustand('key', 'switched', { seit: JETZT }), ['beginnen', 'key', 'a', 'b', SPAETER]],
    [zustand('code-key', 'prepared', code), ['beenden', 'code-key']],
    [
      zustand('code-key', 'published', { ...code, seit: JETZT }),
      ['weiter', 'code-key', 'published', SPAETER],
    ],
  ];
  for (const [inhalt, [befehl, ...args]] of faelle) {
    const file = privat(inhalt);
    const lauf = rotation(befehl, file, ...args);
    assert.equal(lauf.status, 1, `${befehl} ${args}: ${lauf.stdout}${lauf.stderr}`);
    assert.equal(readFileSync(file, 'utf8'), inhalt);
  }
  // Aus prepared beginnt die Rotation neu: Veroeffentlicht ist noch nichts.
  const file = privat(zustand('token', 'prepared'));
  assert.equal(rotation('beginnen', file, 'token', ALT, NEUER, JETZT).status, 0);
  assert.equal(readFileSync(file, 'utf8'), zustand('token', 'prepared', { neu: NEUER }));
});

test('ein beschaedigter oder fremder Zustand wird nie geraten', nurUnix, () => {
  const gut = zustand('token', 'published');
  const faelle = {
    'beschaedigt (phase)': [`${gut}phase=switched\n`, gut.replace('phase=published\n', ''), ''],
    ungueltig: [
      gut.replace('published', 'fertig'),
      gut.replace('format=1', 'format=2'),
      gut.replace('kind=token', 'kind=code-key'),
      gut.replace(NEU, ALT),
      gut.replace(NEU, '$(id)'),
      gut.replaceAll('\n', '\r\n'),
      zustand('token', 'switched'),
      zustand('token', 'switched', { seit: '17' }),
    ],
  };
  for (const [grund, inhalte] of Object.entries(faelle)) {
    for (const inhalt of inhalte) {
      const lauf = rotation('lesen', privat(inhalt), 'dienst');
      assert.equal(lauf.status, 1, inhalt);
      assert.equal(lauf.stdout, inhalt === '' ? 'beschaedigt (format)\n' : `${grund}\n`, inhalt);
    }
  }
  const offen = privat(gut);
  chmodSync(offen, 0o644);
  assert.match(rotation('lesen', offen, 'dienst').stdout, /^muss dem Operator gehoeren/);
  const link = datei();
  symlinkSync(privat(gut), link);
  assert.equal(rotation('lesen', link, 'dienst').stdout, 'keine regulaere Datei\n');
  assert.equal(rotation('lesen', datei(), 'dienst').stdout, 'keine regulaere Datei\n');
});

test('zwei gleichzeitige Anfaenge ergeben eine Rotation', nurUnix, async () => {
  const file = privat();
  const enden = await Promise.all(
    [NEU, NEUER].map(
      (neu) =>
        new Promise((done) => {
          spawn(process.execPath, [
            ...[stoerung('linkSync', 'warten'), TOOL, 'rotation', 'beginnen'],
            ...[file, 'token', ALT, neu, JETZT],
          ]).on('close', done);
        }),
    ),
  );
  assert.deepEqual(enden.sort(), [0, 1]);
  assert.match(readFileSync(file, 'utf8'), /^format=1\nkind=token\nphase=prepared\n/);
});

// ---------------------------------------------------------------------------
// Abbruch und volle Platte
// ---------------------------------------------------------------------------
/** node-Option: vor `funktion` aus node:fs kurz warten oder ein Signal erhalten. */
function stoerung(funktion, art) {
  const modul = join(dir, `stoerung-${funktion}-${art}.mjs`);
  const tun =
    art === 'warten'
      ? 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);'
      : `process.kill(process.pid, '${art}');`;
  writeFileSync(
    modul,
    `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const echt = fs.${funktion};
fs.${funktion} = (...args) => { ${tun} return echt(...args); };
syncBuiltinESMExports();
`,
  );
  return `--import=file://${modul}`;
}

// Mitten im Schreiben: Der Entwurf liegt schon auf der Platte. Die Datei ist
// danach die neue, der Entwurf weg, und der Prozess endet an dem Signal.
test('ein Abbruch waehrend des Schreibens hinterlaesst weder Halbes noch Kopien', nurUnix, () => {
  for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM']) {
    const env = datei('KEY=alt\n');
    const stand = privat(zustand('token', 'published'));
    const schritte = [
      [['env', 'set', env, 'KEY'], env, 'KEY=neu\n'],
      [
        ['rotation', 'weiter', stand, 'dienst', 'switched', SPAETER],
        stand,
        zustand('token', 'switched', { seit: SPAETER }),
      ],
    ];
    for (const [args, file, soll] of schritte) {
      const lauf = cli(args, { wert: 'neu', knoten: [stoerung('renameSync', signal)] });
      assert.equal(lauf.signal, signal, args.join(' '));
      assert.equal(readFileSync(file, 'utf8'), soll);
      assert.deepEqual(reste(), []);
    }
  }
});

// Echte Schreibfehler des Kernels (EFBIG) statt einer Attrappe: Nichts, nur der
// Anfang oder alles bis auf die letzten Zeichen passt.
test('Schreibfehler lassen die Datei unveraendert und keine Teilkopie zurueck', nurUnix, () => {
  // 4094 Byte: Der laengere Wert ueberschreitet 4 KiB erst am Dateiende.
  const vorher = `ERSTE=1\nKEY=wegwerf\nFUELLER=${'x'.repeat(4065)}\n`;
  const file = datei(vorher);
  const stand = privat(zustand('token', 'published'));
  const neu = datei();
  const faelle = [
    [
      ['env', 'set', file, 'KEY'],
      ['0', '1', '4'],
    ],
    [
      ['env', 'ensure', file, 'NEU', '32'],
      ['0', '1', '4'],
    ],
    [
      ['env', 'create', neu, join(ROOT, '.env.example')],
      ['0', '1', '4'],
    ],
    [['rotation', 'weiter', stand, 'dienst', 'switched', SPAETER], ['0']],
  ];
  for (const [args, grenzen] of faelle) {
    for (const grenze of grenzen) {
      const lauf = spawnSync(
        'bash',
        ['-c', 'ulimit -f "$1"; shift; exec "$@"', '-', grenze, process.execPath, TOOL, ...args],
        { encoding: 'utf8', env: { ...process.env, BETRIEB_WERT: 'laengerer-wert' } },
      );
      assert.equal(lauf.status, 2, `${args.join(' ')} ${grenze}: ${lauf.stderr}`);
      assert.match(lauf.stderr, /EFBIG/);
      assert.equal(readFileSync(file, 'utf8'), vorher);
      assert.equal(readFileSync(stand, 'utf8'), zustand('token', 'published'));
      assert.equal(existsSync(neu), false);
      assert.deepEqual(reste(), []);
    }
  }
});
