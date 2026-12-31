// Fachkatalog: ACCESS-TENANT-RLS-001
// Fachkatalog: AUDIT-HASH-CHAIN-001
// =============================================================================
// Die Rolle taxtronik_portal hat genau die Rechte aus testing/portalrechte.ts: Sichten,
// Tabellen, Spalten, Sequenzen und Funktionen, in beide Richtungen verglichen mit dem Katalog
// der Datenbank. Gezählt wird das wirksame Recht (has_*_privilege), also auch, was über PUBLIC
// oder eine Mitgliedschaft käme.
// =============================================================================
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PrismaClient, type PrismaClientInstance } from '../prisma-client';
import { createPostgresAdapter } from '../prisma-adapter';
import { PORTALROLLE } from '../testing/portalanmeldung';
import {
  PORTALFUNKTIONEN,
  PORTALRECHTE,
  PORTALSEQUENZEN,
  PORTAL_ZU,
  type Portalrecht,
} from '../testing/portalrechte';

const url = process.env['DATABASE_URL'];
const RECHT = { SELECT: 't', INSERT: 'a', UPDATE: 'w' } as const;

describe('Liste der Portalrechte', () => {
  it('führt jede Tabelle nur einmal und jede Funktion nur einmal', () => {
    const alle = [...Object.keys(PORTALRECHTE), ...PORTAL_ZU];
    expect(new Set(alle).size).toBe(alle.length);
    expect(new Set(PORTALFUNKTIONEN).size).toBe(PORTALFUNKTIONEN.length);
  });
});

describe.skipIf(!url)('Rechte von taxtronik_portal in PostgreSQL', () => {
  let admin: PrismaClientInstance;
  let spalten: Array<{ tabelle: string; spalte: string }>;

  beforeAll(async () => {
    admin = new PrismaClient({ adapter: createPostgresAdapter(url!) });
    spalten = await admin.$queryRaw`
      SELECT c.relname AS tabelle, a.attname AS spalte
        FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
         AND a.attnum > 0 AND NOT a.attisdropped
       ORDER BY 1, a.attnum`;
  });
  afterAll(() => admin?.$disconnect());

  it('kennt jede Tabelle: mit Rechten oder ausdrücklich zu', () => {
    const vorhanden = [...new Set(spalten.map((s) => s.tabelle))].sort();
    expect([...Object.keys(PORTALRECHTE), ...PORTAL_ZU].sort()).toEqual(vorhanden);
  });

  it('nennt nur Spalten, die es gibt', () => {
    const vorhanden = new Set(spalten.map((s) => `${s.tabelle}.${s.spalte}`));
    const genannt = Object.entries(PORTALRECHTE).flatMap(([tabelle, recht]) =>
      [recht.r, recht.t, recht.a, recht.w].flatMap((liste) =>
        Array.isArray(liste) ? liste.map((spalte) => `${tabelle}.${spalte}`) : [],
      ),
    );
    expect(genannt.filter((name) => !vorhanden.has(name))).toEqual([]);
  });

  it('erlaubt je Spalte genau SELECT, INSERT und UPDATE aus der Liste', async () => {
    const ist = await admin.$queryRaw<Array<{ recht: string }>>`
      SELECT p.art || ' ' || c.relname || '.' || a.attname AS recht
        FROM pg_class c
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
       CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE')) AS p(art)
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
         AND has_column_privilege(${PORTALROLLE}, c.oid, a.attnum, p.art)`;
    const soll = spalten.flatMap(({ tabelle, spalte }) => {
      const recht: Portalrecht = PORTALRECHTE[tabelle] ?? {};
      return (Object.keys(RECHT) as Array<keyof typeof RECHT>)
        .filter((art) => {
          const liste = recht[RECHT[art]];
          return liste === '*' || (Array.isArray(liste) && liste.includes(spalte));
        })
        .map((art) => `${art} ${tabelle}.${spalte}`);
    });
    expect(ist.map((zeile) => zeile.recht).sort()).toEqual(soll.sort());
  });

  it('erlaubt an ganzen Tabellen nur, was die Liste mit * nennt, nie DELETE', async () => {
    // Ganze Tabellen in SELECT, INSERT und UPDATE deckt der Spaltenvergleich; eine Liste
    // statt „*“ darf aber auch später hinzukommende Spalten nicht freigeben.
    const ist = await admin.$queryRaw<Array<{ recht: string }>>`
      SELECT p.art || ' ' || c.relname AS recht
        FROM pg_class c
       CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'),
                          ('REFERENCES'), ('TRIGGER'), ('MAINTAIN')) AS p(art)
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
         AND has_table_privilege(${PORTALROLLE}, c.oid, p.art)`;
    const soll = Object.entries(PORTALRECHTE).flatMap(([tabelle, recht]) =>
      (Object.keys(RECHT) as Array<keyof typeof RECHT>)
        .filter((art) => recht[RECHT[art]] === '*')
        .map((art) => `${art} ${tabelle}`),
    );
    expect(ist.map((zeile) => zeile.recht).sort()).toEqual(soll.sort());
  });

  it('liest über die Sichten genau die Spalten der Liste', async () => {
    const ist = await admin.$queryRaw<Array<{ spalte: string }>>`
      SELECT c.relname || '.' || a.attname AS spalte
        FROM pg_class c
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
       WHERE c.relnamespace = 'portal'::regnamespace AND c.relkind <> 'i'
         AND has_column_privilege(${PORTALROLLE}, c.oid, a.attnum, 'SELECT')`;
    const soll = spalten
      .filter(({ tabelle, spalte }) => {
        const liste = PORTALRECHTE[tabelle]?.r;
        return liste === '*' || (Array.isArray(liste) && liste.includes(spalte));
      })
      .map(({ tabelle, spalte }) => `${tabelle}.${spalte}`);
    expect(ist.map((zeile) => zeile.spalte).sort()).toEqual(soll.sort());
  });

  // Ein roher Wert in der Sicht wäre wieder vor der Policy vergleichbar, ein leckfreier
  // Durchreicher auch; und nur der Eigentümer taxtronik_app unterliegt den Policies.
  it('gibt über die Sichten nur Kennungen unverändert heraus, alles andere über portal_value', async () => {
    const sichten = await admin.$queryRaw<
      Array<{ name: string; eigentuemer: string; text: string; kennungen: string[] }>
    >`
      SELECT c.relname AS name, pg_get_userbyid(c.relowner) AS eigentuemer,
             pg_get_viewdef(c.oid) AS text,
             ARRAY(SELECT a.attname::text FROM pg_attribute a
                    WHERE a.attrelid = c.oid AND a.attnum > 0 AND a.atttypid = 'uuid'::regtype)
               AS kennungen
        FROM pg_class c WHERE c.relnamespace = 'portal'::regnamespace AND c.relkind = 'v'`;
    expect(sichten.length).toBeGreaterThan(0);
    const roh = sichten.flatMap(({ name, text, kennungen }) =>
      text
        .replace(/^\s*SELECT\s+/, '')
        .split(/\n\s+FROM /)[0]!
        .split(/,\s*\n\s*/)
        .map((ausdruck) => ausdruck.trim().replaceAll('"', ''))
        .filter((ausdruck) => !/^app\.portal_value\([\w.]+\) AS \w+$/.test(ausdruck))
        .map((ausdruck) => ausdruck.split('.').at(-1)!)
        .filter((spalte) => !kennungen.includes(spalte))
        .map((spalte) => `${name}.${spalte}`),
    );
    expect(roh).toEqual([]);
    expect([...new Set(sichten.map((sicht) => sicht.eigentuemer))]).toEqual(['taxtronik_app']);
    expect(
      await admin.$queryRaw`
        SELECT p.proleakproof AS leckfrei, l.lanname AS sprache
          FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
         WHERE p.oid = 'app.portal_value(anyelement)'::regprocedure`,
    ).toEqual([{ leckfrei: false, sprache: 'plpgsql' }]);
  });

  it('erlaubt an Sequenzen nur USAGE für den Schlüssel der Prüfkette', async () => {
    const ist = await admin.$queryRaw<Array<{ recht: string }>>`
      SELECT p.art || ' ' || c.relname AS recht
        FROM pg_class c CROSS JOIN (VALUES ('USAGE'), ('SELECT'), ('UPDATE')) AS p(art)
       WHERE c.relkind = 'S' AND c.relnamespace NOT IN ('pg_catalog'::regnamespace)
         AND has_sequence_privilege(${PORTALROLLE}, c.oid, p.art)`;
    expect(ist.map((zeile) => zeile.recht)).toEqual(PORTALSEQUENZEN.map((name) => `USAGE ${name}`));
  });

  it('erlaubt genau die genannten Funktionen, auch über PUBLIC keine weitere', async () => {
    // Funktionen der Erweiterungen (pgcrypto, pg_trgm, citext) rechnen nur mit ihren Argumenten.
    const ist = await admin.$queryRaw<Array<{ name: string }>>`
      SELECT CASE n.nspname WHEN 'app' THEN '' ELSE n.nspname || '.' END
               || p.proname || '(' || oidvectortypes(p.proargtypes) || ')' AS name
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
         AND has_function_privilege(${PORTALROLLE}, p.oid, 'EXECUTE')
         AND NOT EXISTS (
           SELECT 1 FROM pg_depend d
            WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')`;
    expect(ist.map((zeile) => zeile.name).sort()).toEqual([...PORTALFUNKTIONEN].sort());
  });

  it('öffnet und beendet Sitzungen allein', async () => {
    const [fremd] = await admin.$queryRaw<Array<{ anzahl: number }>>`
      SELECT count(*)::integer AS anzahl
        FROM pg_proc p, unnest(ARRAY['taxtronik_app', 'taxtronik_owner', 'taxtronik_drill']) rolle
       WHERE p.oid IN ('app.portal_session_open(text)'::regprocedure,
                       'app.portal_session_end(text)'::regprocedure)
         AND has_function_privilege(rolle, p.oid, 'EXECUTE')`;
    expect(fremd!.anzahl).toBe(0);
  });

  it('erreicht nur die Schemas public, portal und app und legt nichts an', async () => {
    const ist = await admin.$queryRaw<Array<{ recht: string }>>`
      SELECT p.art || ' ' || n.nspname AS recht
        FROM pg_namespace n CROSS JOIN (VALUES ('USAGE'), ('CREATE')) AS p(art)
       WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
         AND has_schema_privilege(${PORTALROLLE}, n.oid, p.art)
       ORDER BY 1`;
    expect(ist.map((zeile) => zeile.recht)).toEqual(['USAGE app', 'USAGE portal', 'USAGE public']);
  });
});
