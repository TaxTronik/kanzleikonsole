// =============================================================================
// Prüft Listen der Operator-CLI mit den Funktionen der vendorten Verträge
// (packages/{tcms,fibu}-contract): parseSchluesselListe, parsePrivatenSchluessel,
// signiereMitProfil und pruefeMitProfil. Die Betriebs- und Compose-Tests bauen die
// Regeln der Dienste damit nicht nach.
//
//   node scripts/tests/dienst-vertrag.mjs <tcms|fibu> liste
//   node scripts/tests/dienst-vertrag.mjs <tcms|fibu> zugang <aufrufer>…
//
// Werte kommen nur aus der Umgebung: DV_TOKENS, DV_SCHLUESSEL und je Aufrufer
// DV_<AUFRUFER>_TOKEN, _KID, _PRIVAT. Die Ausgabe nennt je Schlüssel Aufrufer, kid
// und Arten; Meldungen nennen keine Werte. Exit 1 bei einem Verstoß.
//
// `teileTokenEintrag` und `pruefeAufrufer` gehören zum Dienst und sind nicht
// vendort. Hier gilt für Token-Einträge die Aufruferregel des Vertrags; die
// Funktionen selbst laufen im echten Image (scripts/ci/dienst-listen.sh).
// =============================================================================
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WURZEL = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// Die Verträge importieren ohne Endung ('./akteur'), wie es ihr Bundler erlaubt.
registerHooks({
  resolve(ziel, umgebung, weiter) {
    const ohneEndung = ziel.startsWith('.') && !/\.[a-z]+$/.test(ziel);
    const imVertrag = /\/packages\/(tcms|fibu)-contract\/src\//.test(umgebung.parentURL ?? '');
    return weiter(ohneEndung && imVertrag ? `${ziel}.ts` : ziel, umgebung);
  },
});

const pakete = {
  tcms: async () => {
    const v = await import('../../packages/tcms-contract/src/signatur.ts');
    return { v, profil: v.TCMS_AKTEUR_PROFIL, trenner: /,/ };
  },
  fibu: async () => {
    const v = await import('../../packages/fibu-contract/src/basis/akteur-jws.ts');
    const { AKTEUR_PROFIL } = await import('../../packages/fibu-contract/src/akteur.ts');
    return { v, profil: AKTEUR_PROFIL, trenner: /[\s,]+/ };
  },
};

/** Akteursarten je Aufrufer (FIBU-DIENST-001, TCMS-DIENST-001). */
export const ARTEN = {
  tcms: { kanzlei: ['KANZLEI', 'SYSTEM'], portal: ['MANDANT'] },
  fibu: { kanzlei: ['KANZLEI', 'PRUEFER', 'SYSTEM'], portal: ['MANDANT'] },
};

const zusatz = {
  tcms: {
    KANZLEI: () => ({ rol: { adm: false, bt: false } }),
    MANDANT: () => ({ cli: { id: randomUUID(), bt: false, hb: false } }),
  },
  fibu: {
    KANZLEI: () => ({ rechte: [], ltg: false }),
    MANDANT: () => ({ cli: { id: randomUUID() } }),
  },
};

function verlange(bedingung, meldung) {
  if (!bedingung) throw new Error(meldung);
}

function leseTokens(v, trenner, text) {
  return text
    .trim()
    .split(trenner)
    .map((eintrag, i) => {
      const [aufrufer, token = '', ...rest] = eintrag.trim().split(':');
      verlange(
        rest.length === 0 && token !== '' && v.AufruferSchema.safeParse(aufrufer).success,
        `Tokenliste: Eintrag ${i + 1} hat nicht die Form <aufrufer>:<token>`,
      );
      return { aufrufer, token };
    });
}

/** Akteursbestätigung über `GET <pfad>` ohne Body mit dem Schlüssel von `zugang`. */
export async function bestaetige(dienst, zugang, art, pfad, iat = Math.floor(Date.now() / 1000)) {
  const { v, profil } = await pakete[dienst]();
  const claims = {
    iss: 'kanzleikonsole',
    aud: dienst,
    iat,
    exp: iat + 60,
    jti: randomBytes(18).toString('base64url'),
    tnt: randomUUID(),
    sub: randomUUID(),
    knd: art,
    nam: 'Probe Muster',
    ...zusatz[dienst][art]?.(),
    req: { m: 'GET', p: pfad, b: v.bodySha256(new Uint8Array()) },
  };
  const privateKey = v.parsePrivatenSchluessel(zugang.privat);
  return v.signiereMitProfil(profil, claims, { kid: zugang.kid, privateKey });
}

/** Der Zugang bestätigt genau die Arten seines Aufrufers; jede andere weist der Vertrag ab. */
async function pruefeZugang(dienst, { v, profil }, listen, aufrufer, zugang) {
  const treffer = listen.tokens.find((t) => t.token === zugang.token);
  verlange(treffer?.aufrufer === aufrufer, `${aufrufer}: Token nicht unter dem Aufrufer gelistet`);
  const eintrag = listen.schluessel.get(zugang.kid);
  verlange(eintrag?.aufrufer === aufrufer, `${aufrufer}: kid nicht unter dem Aufrufer gelistet`);
  const pfad = '/v1/probe';
  const iat = Math.floor(Date.now() / 1000);
  for (const art of profil.arten) {
    const ergebnis = v.pruefeMitProfil(profil, await bestaetige(dienst, zugang, art, pfad, iat), {
      schluessel: listen.schluessel,
      aufrufer: treffer.aufrufer,
      jetzt: new Date(iat * 1000),
      anfrage: { methode: 'GET', pfad, bodySha256: v.bodySha256(new Uint8Array()) },
    });
    const soll = ARTEN[dienst][aufrufer].includes(art) ? 'ok' : 'SCHLUESSEL_AKTEURSART';
    const ist = ergebnis.ok ? 'ok' : ergebnis.grund;
    verlange(ist === soll, `${aufrufer}: ${art} ergibt ${ist}, erwartet ${soll}`);
  }
}

/**
 * Wirft bei einem Verstoß. `zugaenge` je Aufrufer `{ token, kid, privat }`; liefert je
 * Schlüssel `<aufrufer> <kid> <Arten>`.
 */
export async function pruefeListen(dienst, { tokens, schluessel }, zugaenge = {}) {
  const vertrag = await pakete[dienst]();
  const listen = {
    schluessel: vertrag.v.parseSchluesselListe(
      vertrag.profil,
      schluessel.trim().split(vertrag.trenner).join(','),
    ),
    tokens: leseTokens(vertrag.v, vertrag.trenner, tokens),
  };
  for (const [aufrufer, zugang] of Object.entries(zugaenge)) {
    await pruefeZugang(dienst, vertrag, listen, aufrufer, zugang);
  }
  return [...listen.schluessel].map(([kid, e]) => `${e.aufrufer} ${kid} ${e.arten.join('+')}`);
}

/** Zugänge beider Aufrufer und Listen, erzeugt von den Funktionen der CLI; Wegwerfwerte. */
export function erzeugeMitCli(dienst) {
  const skript = `
    source "$1/scripts/ops-lib.sh"
    for aufrufer in kanzlei portal; do
      token="$(tcms_generate_token)"
      tcms_generate_keypair ""
      printf '%s\\n' "$token" "$_TCMS_GEN_KID" "$_TCMS_GEN_PRIVATE"
      tokens+=("$token") schluessel+=("$_TCMS_GEN_KID=$_TCMS_GEN_PUBLIC")
    done
    printf '%s\\n' "$(dienst_liste "$2" token "\${tokens[@]}")" "$(dienst_liste "$2" key "\${schluessel[@]}")"`;
  const lauf = spawnSync('bash', ['-c', skript, 'bash', WURZEL, dienst], { encoding: 'utf8' });
  verlange(lauf.status === 0, `Die CLI erzeugt keine Listen: ${lauf.stderr}`);
  const z = lauf.stdout.trimEnd().split('\n');
  verlange(z.length === 8, `Die CLI liefert ${z.length} statt 8 Zeilen`);
  return {
    kanzlei: { token: z[0], kid: z[1], privat: z[2] },
    portal: { token: z[3], kid: z[4], privat: z[5] },
    listen: { tokens: z[6], schluessel: z[7] },
  };
}

/** Zugang eines Aufrufers aus DV_<AUFRUFER>_*. */
export function zugangAusUmgebung(aufrufer) {
  const wert = (name) => process.env[`DV_${aufrufer.toUpperCase()}_${name}`] ?? '';
  return { token: wert('TOKEN'), kid: wert('KID'), privat: wert('PRIVAT') };
}

async function main([dienst, befehl, ...aufrufer]) {
  verlange(
    Object.hasOwn(pakete, dienst ?? '') && ['liste', 'zugang'].includes(befehl),
    'Aufruf: dienst-vertrag.mjs <tcms|fibu> <liste|zugang> [aufrufer…]',
  );
  const wert = (name) => process.env[`DV_${name}`] ?? '';
  const zugaenge = aufrufer.map((name) => [name, zugangAusUmgebung(name)]);
  const listen = { tokens: wert('TOKENS'), schluessel: wert('SCHLUESSEL') };
  const zeilen = await pruefeListen(dienst, listen, Object.fromEntries(zugaenge));
  console.log(zeilen.join('\n'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e instanceof Error ? e.message : 'ungültig');
    process.exitCode = 1;
  });
}
