// =============================================================================
// Protokoll aller festgeschriebenen Schreibzugriffe für DB-Suiten.
//
// Ein Trigger je Tabelle hält jede eingefügte, geänderte und gelöschte Zeile fest,
// gleich über welche Verbindung und Rolle. Der Eintrag entsteht in derselben
// Transaktion: Rollt sie zurück, verschwindet er. So belegt eine Suite „nichts
// geschrieben“ für die ganze Datenbank statt für einzelne erwartete Tabellen.
//
// Nur für die Kopie eines Testprozesses; mit DB_TEST_WORKERS=1 laufen die Suiten
// auf der angegebenen Datenbank, deshalb baut `entfernen` alles wieder ab.
// =============================================================================

import { mitAdminVerbindung } from './admin-verbindung';

export interface Schreibzugriff {
  tabelle: string;
  art: 'INSERT' | 'UPDATE' | 'DELETE';
}

export interface Schreibprotokoll {
  /** Setzt den Anfang für die nächste Auswertung. */
  beginnen(): Promise<void>;
  /** Festgeschriebene Schreibzugriffe seit `beginnen`, in ihrer Reihenfolge. */
  seitBeginn(): Promise<Schreibzugriff[]>;
  entfernen(): Promise<void>;
}

type Leser = {
  $queryRawUnsafe<T>(sql: string, ...werte: unknown[]): Promise<T>;
};

const ABBAU = `
  DROP TABLE IF EXISTS test_schreibprotokoll.eintrag;
  DROP FUNCTION IF EXISTS test_schreibprotokoll.festhalten() CASCADE;
  DROP SCHEMA IF EXISTS test_schreibprotokoll;`;

const AUFBAU = `${ABBAU}
  CREATE SCHEMA test_schreibprotokoll;
  CREATE TABLE test_schreibprotokoll.eintrag (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, tabelle text NOT NULL, art text NOT NULL);
  CREATE FUNCTION test_schreibprotokoll.festhalten() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $f$
  BEGIN
    INSERT INTO test_schreibprotokoll.eintrag (tabelle, art) VALUES (TG_TABLE_NAME, TG_OP);
    RETURN NULL;
  END $f$;
  GRANT USAGE ON SCHEMA test_schreibprotokoll TO PUBLIC;
  GRANT SELECT ON test_schreibprotokoll.eintrag TO PUBLIC;
  DO $b$
  DECLARE t regclass;
  BEGIN
    FOR t IN SELECT c.oid FROM pg_class c
              WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
                AND NOT c.relispartition
    LOOP
      EXECUTE format('CREATE TRIGGER zz_test_schreibprotokoll AFTER INSERT OR UPDATE OR DELETE
        ON %s FOR EACH ROW EXECUTE FUNCTION test_schreibprotokoll.festhalten()', t);
    END LOOP;
  END $b$;`;

/** Richtet das Protokoll ein; `leser` ist eine beliebige Verbindung der Suite. */
export async function schreibprotokoll(leser: Leser): Promise<Schreibprotokoll> {
  const alsAdmin = (sql: string) =>
    mitAdminVerbindung(async (admin) => {
      // Ein Block je Aufruf; Prisma führt nur einzelne Anweisungen vorbereitet aus.
      await admin.$transaction(async (tx) => {
        for (const teil of anweisungen(sql)) await tx.$executeRawUnsafe(teil);
      });
    });
  await alsAdmin(AUFBAU);
  let ab = 0n;
  return {
    beginnen: async () => {
      const [zeile] = await leser.$queryRawUnsafe<Array<{ id: bigint }>>(
        'SELECT coalesce(max(id), 0) AS id FROM test_schreibprotokoll.eintrag',
      );
      ab = BigInt(zeile!.id);
    },
    seitBeginn: () =>
      leser.$queryRawUnsafe<Schreibzugriff[]>(
        'SELECT tabelle, art FROM test_schreibprotokoll.eintrag WHERE id > $1::bigint ORDER BY id',
        ab.toString(),
      ),
    entfernen: () => alsAdmin(ABBAU),
  };
}

/** Trennt an Semikolons am Zeilenende außerhalb von $f$ und $b$. */
function anweisungen(sql: string): string[] {
  const teile: string[] = [];
  let offen = '';
  for (const zeile of sql.split('\n')) {
    offen += `${zeile}\n`;
    const imBlock = (offen.match(/\$[fb]\$/g)?.length ?? 0) % 2 === 1;
    if (!imBlock && zeile.trimEnd().endsWith(';')) {
      teile.push(offen.trim());
      offen = '';
    }
  }
  return teile;
}
