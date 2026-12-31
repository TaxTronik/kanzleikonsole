// =============================================================================
// Angriff: Was antwortet die Datenbank einer Person ohne Zugriff?
//
// Jeder Befehl läuft als App-Rolle im Kontext der Person; `versuche` rollt ihn zurück.
// Anders als in der Schutzprobe wirken Trigger und Fremdschlüssel wie im Betrieb,
// denn auch sie lesen, ändern und melden etwas. CHECK-Bedingungen fehlen, weil die
// Zeilen der Probewelt keine fachlich gültigen Werte tragen.
// =============================================================================

import { inProbewelt, KONTEXT, text, type Person, type Probewelt } from './probewelt';

/** Niemand davon darf den vertraulichen Mandanten öffnen; `fachlich` hat hier keine Rolle. */
export const OHNE_ZUGRIFF = [
  'fremd',
  'fachlich',
  'pruefer',
  'gesperrt',
] as const satisfies readonly Person[];

/** Stellt die Kanzlei auf Zugriff nur für Zuständige um. */
export const RESTRICTED = `UPDATE tenant_setting SET value = '{"clientAccessMode":"RESTRICTED"}'
  WHERE tenant_id = ${text(KONTEXT.leitung[0])} AND key = 'access'`;

const OHNE_ROLLE = `DELETE FROM staff_role WHERE staff_user_id = ${text(KONTEXT.fachlich[1])}`;

export interface Antwort {
  /** SQLSTATE der Ablehnung, `null` bei Erfolg. */
  fehler: string | null;
  meldung: string | null;
  detail: string | null;
  bedingung: string | null;
  /** Getroffene Zeilen eines Schreibbefehls. */
  zeilen: number | null;
  /** Gelesene Zeilen eines SELECT. */
  werte: Array<Record<string, unknown>> | null;
  /** Wert von `danach`, vor dem Zurückrollen als Eigentümer gelesen. */
  danach: unknown;
}

export interface Angriff extends Probewelt {
  versuche: (person: Person, befehl: string, danach?: string) => Promise<Antwort>;
  /** Wie `versuche`, ein gelungener Befehl bleibt aber für die folgenden Schritte bestehen. */
  begehe: (person: Person, befehl: string) => Promise<Antwort>;
}

const ANTWORT = `
  CREATE FUNCTION pg_temp.antwort(befehl text, danach text, k text, a text, art text, bleibt boolean)
  RETURNS jsonb LANGUAGE plpgsql AS $f$
  DECLARE n bigint; w jsonb; nach jsonb; d text; c text;
  BEGIN
    PERFORM set_config('app.current_tenant_id', k, true), set_config('app.current_actor_id', a, true),
            set_config('app.current_actor_type', art, true), set_config('role', 'taxtronik_app', true);
    IF befehl ~* '^\\s*(select|with)\\M' THEN
      EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(x)), ''[]'') FROM (%s) x', befehl) INTO w;
    ELSE
      EXECUTE befehl;
      GET DIAGNOSTICS n = ROW_COUNT;
    END IF;
    SET CONSTRAINTS ALL IMMEDIATE;
    PERFORM set_config('role', 'none', true), set_config('app.current_tenant_id', '', true),
            set_config('app.current_actor_id', '', true), set_config('app.current_actor_type', '', true);
    IF danach <> '' THEN EXECUTE 'SELECT to_jsonb((' || danach || '))' INTO nach; END IF;
    IF bleibt THEN SET CONSTRAINTS ALL DEFERRED; RETURN jsonb_build_object('zeilen', n); END IF;
    RAISE EXCEPTION USING ERRCODE = 'ZZ001',
      MESSAGE = jsonb_build_object('zeilen', n, 'werte', w, 'danach', nach)::text;
  EXCEPTION
    WHEN SQLSTATE 'ZZ001' THEN RETURN SQLERRM::jsonb;
    WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS d = PG_EXCEPTION_DETAIL, c = CONSTRAINT_NAME;
      RETURN jsonb_build_object('fehler', SQLSTATE, 'meldung', SQLERRM, 'detail', d, 'bedingung', c);
  END $f$`;

/** Probewelt, in der nach `vorher` (ohne Trigger) alles wirkt wie im Betrieb. */
export const angriff = <T>(
  vorher: readonly string[],
  lauf: (welt: Angriff) => Promise<T>,
  optionen?: { timeout?: number },
): Promise<T> =>
  inProbewelt(async (welt) => {
    for (const befehl of [ANTWORT, OHNE_ROLLE, ...vorher]) await welt.sql(befehl);
    await welt.sql('SET LOCAL session_replication_role = origin');
    const stellen = async (
      person: Person,
      befehl: string,
      danach: string,
      bleibt: boolean,
    ): Promise<Antwort> => {
      const werte = [befehl, danach, ...KONTEXT[person]].map(text).join(', ');
      const [zeile] = await welt.tx.$queryRawUnsafe<[{ antwort: Partial<Antwort> }]>(
        `SELECT pg_temp.antwort(${werte}, ${bleibt}) AS antwort`,
      );
      const leer = { fehler: null, meldung: null, detail: null, bedingung: null };
      return { ...leer, zeilen: null, werte: null, danach: null, ...zeile.antwort };
    };
    return lauf({
      ...welt,
      versuche: (person, befehl, danach = '') => stellen(person, befehl, danach, false),
      begehe: (person, befehl) => stellen(person, befehl, '', true),
    });
  }, optionen);
