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
} from './probewelt';

/** Erlaubte Vorgänge je Person: r lesen, a anlegen, w ändern, d löschen; leer, wenn keiner. */
export type Schutzbild = Record<Person, string>;

export interface Messung {
  bild: Record<string, Schutzbild>;
  /** Rechte, die der zuständigen Person ohne ihre Einzelrechte (staff_permission) fehlen. */
  nurMitEinzelrecht: Record<string, string>;
}

/** Spalten, an denen die Rolle das Recht hat; hat sie keines, alle: Der Versuch scheitert dann. */
const erlaubte = (spalten: readonly Spalte[], recht: 'anlegbar' | 'aenderbar') => {
  const mitRecht = spalten.filter((s) => s[recht] && !s.erzeugt);
  return mitRecht.length > 0 ? mitRecht : spalten;
};

export async function schutzprobe(): Promise<Messung> {
  return inProbewelt(async ({ tx, sql, tabellen }) => {
    await sql(VERSUCH);
    const versuche = [...tabellen.values()].map((s) => {
      const name = `public."${s[0]!.tabelle}"`;
      const spalte = `"${erlaubte(s, 'aenderbar')[0]!.spalte}"`;
      const befehle = [
        `SELECT 1 FROM ${name} WHERE ${zeile(s)}`,
        einfuegen(erlaubte(s, 'anlegbar'), 'vertraulich'),
        `UPDATE ${name} SET ${spalte} = ${spalte} WHERE ${zeile(s)}`,
        `DELETE FROM ${name} WHERE ${zeile(s)}`,
      ];
      return `(${[s[0]!.tabelle, ...befehle].map(text).join(', ')})`;
    });
    const messen = (personen: readonly Person[]) =>
      tx.$queryRawUnsafe<Array<{ tabelle: string; person: Person; erlaubt: string }>>(`
      SELECT t.tabelle, p.person,
             concat(CASE WHEN pg_temp.versuch(t.r, NULL, p.k, p.a, p.art) THEN 'r' END,
                    CASE WHEN pg_temp.versuch(t.a, t.d, p.k, p.a, p.art) THEN 'a' END,
                    CASE WHEN pg_temp.versuch(t.w, NULL, p.k, p.a, p.art) THEN 'w' END,
                    CASE WHEN pg_temp.versuch(t.d, NULL, p.k, p.a, p.art) THEN 'd' END) AS erlaubt
        FROM (VALUES ${versuche.join(', ')}) AS t(tabelle, r, a, w, d),
             (VALUES ${personen
               .map((person) => `(${[person, ...KONTEXT[person]].map(text).join(', ')})`)
               .join(', ')}) AS p(person, k, a, art)`);
    const bild: Record<string, Schutzbild> = {};
    for (const { tabelle, person, erlaubt } of await messen(PERSONEN)) {
      (bild[tabelle] ??= {} as Schutzbild)[person] = erlaubt;
    }
    // Nur die Probezeile von staff_permission bleibt, sie ist selbst Gegenstand der Messung.
    await sql(`DELETE FROM staff_permission
                WHERE NOT (${zeile(tabellen.get('staff_permission')!)})`);
    const nurMitEinzelrecht: Record<string, string> = {};
    for (const { tabelle, erlaubt } of await messen(['zustaendig'])) {
      const fehlt = [...bild[tabelle]!.zustaendig].filter((r) => !erlaubt.includes(r)).join('');
      if (fehlt) nurMitEinzelrecht[tabelle] = fehlt;
    }
    return { bild, nurMitEinzelrecht };
  });
}

/** Führt einen Befehl als App-Rolle aus, meldet, ob er die Zeile traf, und nimmt ihn zurück. */
const VERSUCH = `
  CREATE FUNCTION pg_temp.versuch(befehl text, vorher text, k text, a text, art text)
  RETURNS boolean LANGUAGE plpgsql AS $f$
  DECLARE n bigint;
  BEGIN
    IF vorher IS NOT NULL THEN EXECUTE vorher; END IF;
    PERFORM set_config('app.current_tenant_id', k, true), set_config('app.current_actor_id', a, true),
            set_config('app.current_actor_type', art, true), set_config('role', 'taxtronik_app', true);
    EXECUTE befehl;
    GET DIAGNOSTICS n = ROW_COUNT;
    RAISE EXCEPTION USING ERRCODE = 'ZZ001', MESSAGE = n;
  EXCEPTION
    -- Fehlendes Recht oder WITH CHECK; jeder andere Fehler bricht die Probe ab.
    WHEN insufficient_privilege THEN RETURN false;
    WHEN SQLSTATE 'ZZ001' THEN RETURN SQLERRM <> '0';
  END $f$`;
