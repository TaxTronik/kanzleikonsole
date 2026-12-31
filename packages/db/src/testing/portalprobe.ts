// =============================================================================
// Schutzprobe der Portalrolle: dieselben vier Versuche je Tabelle wie in schutzprobe.ts,
// aber angemeldet als taxtronik_portal und nur mit den Spalten aus PORTALRECHTE. Gelesen wird
// über die Sicht im Schema `portal`, geschrieben in die Tabelle.
//
// Die Portalrolle ist keine weitere Person in `PERSONEN`: Dort entscheiden Policies und die
// Spalten der App-Rolle, hier zusätzlich die Anmeldung (app.current_actor_type) und die
// eigenen Spaltenrechte.
// =============================================================================

import { einfuegen, inProbewelt, KONTEXT, text, wert, zeile, type Spalte } from './probewelt';
import { PORTALROLLE, probesitzung } from './portalanmeldung';
import { PORTALRECHTE, type Spalten } from './portalrechte';
import { erlaubte, versuchAls } from './schutzprobe';

const mitSitzung = ([kanzlei, kontakt, art]: readonly [string, string, string]) =>
  [kanzlei, kontakt, art, probesitzung(kontakt)] as const;

/**
 * Kontext je Fall, zuletzt das Geheimnis der Sitzung. Die unteren sind, was ein übernommener
 * Portalprozess ohne sie setzen könnte.
 */
const FAELLE = {
  kontakt: mitSitzung(KONTEXT.kontakt),
  kontaktFremd: mitSitzung(KONTEXT.kontaktFremd),
  kontaktZweitprofil: mitSitzung(KONTEXT.kontaktZweitprofil),
  kontaktGesperrt: mitSitzung(KONTEXT.kontaktGesperrt),
  kontaktGenannt: [...KONTEXT.kontakt, ''],
  alsLeitung: [...KONTEXT.leitung, ''],
  alsSystem: [...KONTEXT.system, ''],
  gast: [KONTEXT.kontakt[0], KONTEXT.kontakt[1], 'PORTAL_GAST', ''],
  ohneArt: [KONTEXT.kontakt[0], KONTEXT.kontakt[1], '', ''],
} as const;
export type Portalfall = keyof typeof FAELLE;
export type Portalbild = Record<Portalfall, string>;

const nur = (spalten: readonly Spalte[], offen: Spalten | undefined, sonst: readonly Spalte[]) =>
  offen === undefined
    ? sonst
    : spalten.filter((s) => !s.erzeugt && (offen === '*' || offen.includes(s.spalte)));

function versuche(s: readonly Spalte[]): string {
  const tabelle = s[0]!.tabelle;
  const recht = PORTALRECHTE[tabelle] ?? {};
  const wo = zeile(s);
  // Eine Bedingung in der Tabelle selbst nennt nur, was die Rolle dort liest.
  const woTabelle = zeile(s.filter((x) => recht.t?.includes(x.spalte))) || wo;
  // Der Wert, den die Zeile schon hat, als Konstante: Lesen darf die Rolle ihn hier nicht.
  const geaendert = nur(s, recht.w, erlaubte(s, 'aenderbar'))[0]!;
  const bisher = wert(geaendert, 'vertraulich');
  const angelegt = nur(s, recht.a, erlaubte(s, 'anlegbar'));
  return `(${[
    tabelle,
    `DELETE FROM public."${tabelle}" WHERE ${wo}`,
    recht.r
      ? `SELECT 1 FROM portal."${tabelle}" WHERE ${wo}`
      : `SELECT 1 FROM public."${tabelle}" WHERE ${woTabelle}`,
    einfuegen(angelegt, 'vertraulich'),
    `UPDATE public."${tabelle}" SET "${geaendert.spalte}" = ${bisher === null ? 'DEFAULT' : text(bisher)}
      WHERE ${woTabelle}`,
    `DELETE FROM public."${tabelle}" WHERE ${wo}`,
  ]
    .map(text)
    .join(', ')})`;
}

/** Erlaubte Vorgänge je Tabelle und Fall an der Zeile des vertraulichen Mandanten. */
export async function portalprobe(): Promise<Record<string, Portalbild>> {
  return inProbewelt(async ({ tx, sql, tabellen }) => {
    await sql(versuchAls(`'session_authorization', '${PORTALROLLE}'`));
    const gemessen = await tx.$queryRawUnsafe<
      Array<{ tabelle: string; fall: Portalfall; erlaubt: string }>
    >(`
      SELECT t.tabelle, p.fall,
             concat(CASE WHEN pg_temp.versuch(t.r, '', p.k, p.a, p.art, p.sitzung) THEN 'r' END,
                    CASE WHEN pg_temp.versuch(t.a, t.ohne, p.k, p.a, p.art, p.sitzung) THEN 'a' END,
                    CASE WHEN pg_temp.versuch(t.w, '', p.k, p.a, p.art, p.sitzung) THEN 'w' END,
                    CASE WHEN pg_temp.versuch(t.d, '', p.k, p.a, p.art, p.sitzung) THEN 'd' END) AS erlaubt
        FROM (VALUES ${[...tabellen.values()].map(versuche).join(', ')})
               AS t(tabelle, ohne, r, a, w, d),
             (VALUES ${Object.entries(FAELLE)
               .map(([fall, kontext]) => `(${[fall, ...kontext].map(text).join(', ')})`)
               .join(', ')}) AS p(fall, k, a, art, sitzung)`);
    const bild: Record<string, Portalbild> = {};
    for (const { tabelle, fall, erlaubt } of gemessen)
      (bild[tabelle] ??= {} as Portalbild)[fall] = erlaubt;
    return bild;
  });
}
