// =============================================================================
// Schutzprobe: Wer erreicht in der Datenbank eine Zeile eines vertraulichen Mandanten?
//
// Jede Person versucht als App-Rolle, die Zeile des vertraulichen Mandanten zu lesen,
// anzulegen, zu ändern und zu löschen. Gemessen werden allein Rechte und
// Row-Level-Security: Trigger, Fremdschlüssel und CHECK-Bedingungen sind aus. Was sie
// zusätzlich verhindern, zeigt die Probe nicht. Ebenso wenig zeigt sie, was die Rolle
// über Funktionen mit Rechten ihres Eigentümers (SECURITY DEFINER) erreicht.
// =============================================================================

import {
  einfuegen,
  inProbewelt,
  KONTEXT,
  PERSONEN,
  text,
  zeile,
  type Person,
  type Spalte,
  type Welt,
} from './probewelt';

/** Erlaubte Vorgänge je Person: r lesen, a anlegen, w ändern, d löschen; leer, wenn keiner. */
export type Schutzbild = Record<Person, string>;

/** Eine Zeile, die an die Stelle der des vertraulichen Mandanten tritt; `werte` weicht ab. */
export interface Probezeile {
  tabelle: string;
  werte: Readonly<Record<string, string | null>>;
}

/** Diese Personen messen am anderen, nicht vertraulichen Mandanten; zuständig ist `fremd`. */
export const AM_OFFENEN = [
  'leitung',
  'zustaendig',
  'fremd',
  'system',
  'vertretung',
  'pruefer',
  'gesperrt',
] as const satisfies readonly Person[];

export interface Messung {
  /** Rechte an der Zeile des vertraulichen Mandanten. */
  bild: Record<string, Schutzbild>;
  /** Rechte an der Zeile des anderen Mandanten, der nicht vertraulich ist, je Zugriffsmodus. */
  offen: Record<'OPEN' | 'RESTRICTED', Record<string, Partial<Schutzbild>>>;
  /** Rechte an den zusätzlichen Zeilen, in der Reihenfolge der Eingabe. */
  sonder: Schutzbild[];
}

/** Spalten, an denen die Rolle das Recht hat; hat sie keines, alle: Der Versuch scheitert dann. */
export const erlaubte = (spalten: readonly Spalte[], recht: 'anlegbar' | 'aenderbar') => {
  const mitRecht = spalten.filter((s) => s[recht] && !s.erzeugt);
  return mitRecht.length > 0 ? mitRecht : spalten;
};

/** Die vier Versuche an einer Zeile samt Vorbereitung als Tupel für VALUES. */
function versuche(
  s: readonly Spalte[],
  merkmal: string,
  welt: Welt,
  werte: Probezeile['werte'] = {},
): string {
  const name = `public."${s[0]!.tabelle}"`;
  const spalte = `"${erlaubte(s, 'aenderbar')[0]!.spalte}"`;
  const wo = zeile(s, welt, werte);
  const ohneZeile = `DELETE FROM ${name} WHERE ${zeile(s, welt)}`;
  const mitZeile =
    Object.keys(werte).length > 0 ? `${ohneZeile}; ${einfuegen(s, welt, werte)}` : '';
  const befehle = [
    mitZeile,
    ohneZeile,
    `SELECT 1 FROM ${name} WHERE ${wo}`,
    einfuegen(erlaubte(s, 'anlegbar'), welt, werte),
    `UPDATE ${name} SET ${spalte} = ${spalte} WHERE ${wo}`,
    `DELETE FROM ${name} WHERE ${wo}`,
  ];
  return `(${[merkmal, ...befehle].map(text).join(', ')})`;
}

/**
 * Misst jede Tabelle an der Zeile des vertraulichen Mandanten, die genannten zusätzlich
 * am anderen Mandanten in beiden Zugriffsmodi, dazu die abweichenden Zeilen.
 */
export async function schutzprobe(
  mandantentabellen: readonly string[],
  sonderzeilen: readonly Probezeile[],
): Promise<Messung> {
  return inProbewelt(async ({ tx, sql, modusSetzen, tabellen }) => {
    await sql(VERSUCH);
    const messen = async (
      zeilen: readonly string[],
      personen: readonly Person[] = PERSONEN,
    ): Promise<Record<string, Schutzbild>> => {
      const gemessen = await tx.$queryRawUnsafe<
        Array<{ merkmal: string; person: Person; erlaubt: string }>
      >(`
      SELECT t.merkmal, p.person,
             concat(CASE WHEN pg_temp.versuch(t.r, t.mit, p.k, p.a, p.art) THEN 'r' END,
                    CASE WHEN pg_temp.versuch(t.a, t.ohne, p.k, p.a, p.art) THEN 'a' END,
                    CASE WHEN pg_temp.versuch(t.w, t.mit, p.k, p.a, p.art) THEN 'w' END,
                    CASE WHEN pg_temp.versuch(t.d, t.mit, p.k, p.a, p.art) THEN 'd' END) AS erlaubt
        FROM (VALUES ${zeilen.join(', ')}) AS t(merkmal, mit, ohne, r, a, w, d),
             (VALUES ${personen
               .map((person) => `(${[person, ...KONTEXT[person]].map(text).join(', ')})`)
               .join(', ')}) AS p(person, k, a, art)`);
      const bild: Record<string, Schutzbild> = {};
      for (const { merkmal, person, erlaubt } of gemessen) {
        (bild[merkmal] ??= {} as Schutzbild)[person] = erlaubt;
      }
      return bild;
    };

    const bild = await messen(
      [...tabellen].map(([tabelle, s]) => versuche(s, tabelle, 'vertraulich')),
    );
    const sonder = await messen(
      sonderzeilen.map(({ tabelle, werte }, nr) =>
        versuche(tabellen.get(tabelle)!, String(nr), 'vertraulich', werte),
      ),
    );
    const amOffenen = () =>
      messen(
        mandantentabellen.map((tabelle) => versuche(tabellen.get(tabelle)!, tabelle, 'offen')),
        AM_OFFENEN,
      );
    const OPEN = await amOffenen();
    await modusSetzen('RESTRICTED');
    const RESTRICTED = await amOffenen();
    return {
      bild,
      offen: { OPEN, RESTRICTED },
      sonder: sonderzeilen.map((_, nr) => sonder[String(nr)]!),
    };
  });
}

/**
 * Führt einen Befehl unter einer Rolle aus, meldet, ob er die Zeile traf, und nimmt ihn
 * zurück. `rolle` ist die Einstellung, die auf sie wechselt.
 */
export const versuchAls = (rolle: string): string => `
  CREATE FUNCTION pg_temp.versuch(befehl text, vorher text, k text, a text, art text,
                                  sitzung text DEFAULT '')
  RETURNS boolean LANGUAGE plpgsql AS $f$
  DECLARE n bigint;
  BEGIN
    IF vorher <> '' THEN EXECUTE vorher; END IF;
    PERFORM set_config('app.current_tenant_id', k, true), set_config('app.current_actor_id', a, true),
            set_config('app.current_actor_type', art, true),
            set_config('app.portal_session', sitzung, true), set_config(${rolle}, true);
    EXECUTE befehl;
    GET DIAGNOSTICS n = ROW_COUNT;
    RAISE EXCEPTION USING ERRCODE = 'ZZ001', MESSAGE = n;
  EXCEPTION
    -- Fehlendes Recht oder WITH CHECK; jeder andere Fehler bricht die Probe ab.
    WHEN insufficient_privilege THEN RETURN false;
    WHEN SQLSTATE 'ZZ001' THEN RETURN SQLERRM <> '0';
    -- Eindeutigkeit prüft PostgreSQL erst nach WITH CHECK: Das Recht bestand.
    WHEN unique_violation THEN RETURN true;
  END $f$`;
export const VERSUCH = versuchAls("'role', 'taxtronik_app'");
