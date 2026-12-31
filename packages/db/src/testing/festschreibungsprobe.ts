// =============================================================================
// Festschreibungsprobe: Was kann die Anwendung an einer festgeschriebenen Zeile ändern?
//
// Die Zeile steht mit allen Spalten im genannten Zustand. Danach ändert eine
// zugriffsberechtigte Person als App-Rolle jede Spalte einzeln: auf einen anderen
// Wert, auf NULL und, wenn sie leer war, auf einen Wert. Geprüft wird die Spalte
// nach dem UPDATE, denn ein Trigger kann eine Änderung auch still zurücknehmen. Jede
// Tabelle erhält dafür eine Spalte, die keine Schutzfunktion nennt.
// Rechte, Row-Level-Security und die Trigger der Tabelle wirken; Fremdschlüssel und
// CHECK-Bedingungen sind aus.
// =============================================================================

import {
  fuellung,
  inProbewelt,
  KONTEXT,
  text,
  uuid,
  wert,
  zeile,
  type Person,
  type Spalte,
} from './probewelt';

export interface Festschreibungsfall {
  tabelle: string;
  /**
   * Werte des Zustands; `andere_tabelle.spalte` für eine Zeile, von der er abhängt,
   * und `@tabelle` für den Verweis auf deren Zeile.
   */
  zustand: Record<string, string | null>;
  person?: Person;
  /** Spalten, die jede zulässige Änderung mitsetzt, als SQL-Ausdruck (`revision + 1`). */
  mit?: Record<string, string>;
}

export interface Festschreibungsbefund {
  /**
   * Ablehnung eines UPDATE, das nichts ändert. Ist sie nicht leer, sagt die
   * Ablehnung einer Spalte nichts über deren Schutz aus.
   */
  ohneAenderung: string | null;
  spalten: Record<string, Spaltenbefund>;
}

export interface Spaltenbefund {
  /** Zielwerte, die gelingen; `NULL` für das Leeren. */
  aenderbar: string[];
  /** War die Spalte leer, lässt sie sich setzen. */
  nachtragbar: boolean;
  /** Meldungen der Ablehnungen. */
  ablehnung: string[];
}

function andererWert(s: Spalte): string[] {
  if (s.auswahl) return s.auswahl;
  if (s.spalte === 'tenant_id') return [wert(s, 'andereKanzlei')!];
  // Ein Verweis bleibt gültig: Er zeigt auf die Zeile des zweiten Mandanten.
  if (s.typ === 'uuid') {
    return [(s.spalte !== 'id' && wert(s, 'offen')) || uuid('neu', s.tabelle, s.spalte)];
  }
  if (s.typ === 'jsonb') return ['{"probe": 1}'];
  if (s.typ === '_uuid') return [`{${uuid('offen', s.spalte)}}`];
  if (s.typ === '_date') return ['{2098-01-15}'];
  if (s.typ.startsWith('_')) return ['{probe}'];
  if (s.typ === 'bool') return ['true', 'false'];
  if (/^(date|timestamp)/.test(s.typ)) return ['2098-01-15'];
  return [fuellung(s, 'offen')];
}

/** Kennt keine Schutzfunktion; ist sie offen, zählt die Funktion Gesperrtes auf statt Erlaubtes. */
const NEUE_SPALTE = 'probe_neue_spalte';

const verweis = (w: string): string => (w.startsWith('@') ? uuid('vertraulich', w.slice(1)) : w);

export async function festschreibungsprobe(
  faelle: Record<string, Festschreibungsfall>,
): Promise<Record<string, Festschreibungsbefund>> {
  return inProbewelt(async ({ tx, sql, mitTriggern, tabellen }) => {
    await sql(AENDERN);
    await sql(OHNE_EINDEUTIGKEIT);
    for (const tabelle of new Set(Object.values(faelle).map((fall) => fall.tabelle))) {
      await sql(`ALTER TABLE public."${tabelle}" ADD COLUMN ${NEUE_SPALTE} text`);
      tabellen.get(tabelle)?.push({
        ...tabellen.get(tabelle)![0]!,
        spalte: NEUE_SPALTE,
        typ: 'text',
        pflicht: false,
        leer: true,
        erzeugt: false,
        auswahl: null,
        laenge: null,
        ziel: null,
      });
    }
    const ergebnis: Record<string, Festschreibungsbefund> = {};
    for (const [name, { tabelle, zustand, person = 'leitung', mit = {} }] of Object.entries(
      faelle,
    )) {
      const spalten = tabellen.get(tabelle);
      if (!spalten) throw new Error(`Festschreibungsprobe: Tabelle ${tabelle} fehlt.`);
      await sql('SAVEPOINT fall');
      const voll = spalten.filter((s) => !s.erzeugt && wert(s, 'vertraulich') === null);
      if (voll.length) {
        await sql(
          `UPDATE public."${tabelle}" SET ${voll
            .map((s) => `"${s.spalte}" = ${text(fuellung(s, 'vertraulich'))}`)
            .join(', ')} WHERE ${zeile(spalten)}`,
        );
      }
      for (const [ziel, inhalt] of Object.entries(zustand)) {
        const [t, spalte] = ziel.includes('.') ? ziel.split('.') : [tabelle, ziel];
        const treffer = await sql(
          `UPDATE public."${t}" SET "${spalte}" = ${
            inhalt === null ? 'NULL' : text(verweis(inhalt))
          } WHERE ${zeile(tabellen.get(t!)!)}`,
        );
        if (treffer !== 1) throw new Error(`Festschreibungsprobe ${name}: ${ziel} nicht gesetzt.`);
      }
      await mitTriggern(tabelle);
      const kontext = KONTEXT[person].map(text).join(', ');
      const aendern = (spalte: string, ziel: string, leer: string, dazu: string) =>
        `pg_temp.aendern('public."${tabelle}"', ${text(zeile(spalten))}, ${spalte}, ${ziel}, ${leer}, ${dazu}, ${kontext})`;
      const begleitung = (spalte: string) =>
        Object.entries(mit)
          .filter(([s]) => s !== spalte)
          .map(([s, ausdruck]) => `, "${s}" = ${ausdruck}`)
          .join('');
      const [grund] = await tx.$queryRawUnsafe<[{ fehler: string | null }]>(
        `SELECT ${aendern('NULL', 'NULL', 'false', text(begleitung('')))} AS fehler`,
      );
      const versuche = spalten
        .filter((s) => !s.erzeugt)
        .flatMap((s) => [
          ...andererWert(s).map((w) => [s, 'aendern', w] as const),
          ...(s.leer ? [[s, 'leeren', null] as const] : []),
          // Eine geleerte Zustandsspalte wäre ein anderer Zustand.
          ...(s.leer && !(s.spalte in zustand)
            ? [[s, 'nachtragen', andererWert(s)[0]!] as const]
            : []),
        ]);
      const befunde = await tx.$queryRawUnsafe<
        Array<{ spalte: string; art: string; ziel: string | null; fehler: string | null }>
      >(`SELECT v.spalte, v.art, v.ziel, ${aendern('v.spalte', 'v.ziel', "v.art = 'nachtragen'", 'v.dazu')} AS fehler
           FROM (VALUES ${versuche
             .map(
               ([s, art, w]) =>
                 `(${text(s.spalte)}, ${text(art)}, ${w === null ? 'NULL' : text(w)}, ${text(begleitung(s.spalte))})`,
             )
             .join(', ')}) AS v(spalte, art, ziel, dazu)`);
      const je: Record<string, Spaltenbefund> = {};
      for (const { spalte, art, ziel, fehler } of befunde) {
        const b = (je[spalte] ??= { aenderbar: [], nachtragbar: false, ablehnung: [] });
        if (fehler === 'unverändert') continue;
        if (fehler) b.ablehnung.push(fehler);
        else if (art === 'nachtragen') b.nachtragbar = true;
        else b.aenderbar.push(ziel ?? 'NULL');
      }
      ergebnis[name] = { ohneAenderung: grund.fehler, spalten: je };
      await sql('ROLLBACK TO SAVEPOINT fall');
    }
    return ergebnis;
  });
}

/** Ändert eine Spalte als App-Rolle und nimmt es zurück; NULL bei Erfolg, sonst der Grund. */
const AENDERN = `
  CREATE FUNCTION pg_temp.aendern(tabelle text, wo text, spalte text, ziel text, leer boolean,
                                  dazu text, k text, a text, art text)
  RETURNS text LANGUAGE plpgsql AS $f$
  DECLARE vorher text; nachher text; n bigint; nichts boolean := spalte IS NULL;
          bereit boolean := false;
  BEGIN
    IF nichts THEN
      SELECT attname INTO spalte FROM pg_attribute
       WHERE attrelid = tabelle::regclass AND attnum > 0 AND NOT attisdropped
         AND has_column_privilege('taxtronik_app', attrelid, attnum, 'UPDATE')
         AND NOT EXISTS (SELECT 1 FROM regexp_matches(dazu, format('"%s" =', attname)))
       ORDER BY attnum LIMIT 1;
    END IF;
    IF leer THEN
      PERFORM pg_temp.trigger_schalten(tabelle, false);
      EXECUTE format('UPDATE %s SET %I = NULL WHERE %s', tabelle, spalte, wo);
      PERFORM pg_temp.trigger_schalten(tabelle, true);
    END IF;
    EXECUTE format('SELECT %I::text FROM %s WHERE %s', spalte, tabelle, wo) INTO vorher;
    IF nichts THEN ziel := vorher;
    ELSIF NOT leer AND vorher IS NOT DISTINCT FROM ziel THEN RETURN 'unverändert'; END IF;
    PERFORM set_config('app.current_tenant_id', k, true), set_config('app.current_actor_id', a, true),
            set_config('app.current_actor_type', art, true), set_config('role', 'taxtronik_app', true);
    bereit := true;
    EXECUTE format('UPDATE %s SET %I = %L%s WHERE %s RETURNING %I::text', tabelle, spalte, ziel,
                   coalesce(dazu, ''), wo, spalte)
      INTO nachher;
    GET DIAGNOSTICS n = ROW_COUNT;
    RAISE EXCEPTION USING ERRCODE = 'ZZ001', MESSAGE = CASE
      WHEN n = 0 THEN 'keine Zeile' WHEN nichts THEN '' WHEN nachher IS NOT DISTINCT FROM vorher THEN 'still verworfen'
      ELSE '' END;
  EXCEPTION
    WHEN SQLSTATE 'ZZ001' THEN RETURN nullif(SQLERRM, '');
    WHEN OTHERS THEN
      -- Ein Fehler vor dem Rollenwechsel liegt am Aufbau, nicht an der Festschreibung.
      IF NOT bereit THEN RAISE; END IF;
      RETURN SQLSTATE || ' ' || SQLERRM;
  END $f$`;

/** Sonst scheiterte ein gültiger Verweis auf den zweiten Mandanten an dessen eigener Zeile. */
const OHNE_EINDEUTIGKEIT = `
  DO $b$
  DECLARE i record;
  BEGIN
    FOR i IN SELECT x.indexrelid::regclass AS name, x.indrelid::regclass AS tabelle, k.conname
               FROM pg_index x
               JOIN pg_class c ON c.oid = x.indrelid AND c.relnamespace = 'public'::regnamespace
               LEFT JOIN pg_constraint k ON k.conindid = x.indexrelid AND k.contype IN ('u', 'x')
              WHERE x.indisunique AND NOT x.indisprimary
                AND NOT EXISTS (SELECT 1 FROM pg_constraint f
                                 WHERE f.conindid = x.indexrelid AND f.contype = 'f')
    LOOP
      IF i.conname IS NULL THEN EXECUTE format('DROP INDEX %s', i.name);
      ELSE EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', i.tabelle, i.conname);
      END IF;
    END LOOP;
  END $b$`;
