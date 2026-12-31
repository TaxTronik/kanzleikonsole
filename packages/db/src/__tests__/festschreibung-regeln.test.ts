// =============================================================================
// Gemeinsame Regeln der Festschreibung (Pflicht in CI)
// Fachkatalog: INV-LIFECYCLE-FREEZE-001, GWG-RISK-REVIEW-001,
// DSGVO-REQUEST-EVIDENCE-001, PAYROLL-INTAKE-001, POA-LIFECYCLE-001,
// DOC-VERSION-IMMUTABILITY-001, ACCESS-TENANT-RLS-001
//
// - app.festschreibung_abweichungen vergleicht eine Zeile vor und nach der Änderung.
// - Schutzfunktionen nennen Spalten als Text. PostgreSQL prüft das erst beim Aufruf,
//   ein Tippfehler in einer Liste fällt sonst gar nicht auf.
// - Wer eine Zeile löschen und neu anlegen darf, umgeht jede Festschreibung.
//
// Was je Zustand offen ist, misst festschreibung-spalten.test.ts.
// =============================================================================

import { describe, expect, it } from 'vitest';
import { mitAdminVerbindung } from '../testing/admin-verbindung';

describe('app.festschreibung_abweichungen', () => {
  const abweichungen = (
    alt: unknown,
    neu: unknown,
    erlaubt: string | null = '{}',
    nachtragbar: string | null = '{}',
  ) =>
    mitAdminVerbindung(async (admin) => {
      const [zeile] = await admin.$queryRaw<[{ ergebnis: string[] }]>`
        SELECT app.festschreibung_abweichungen(
          ${JSON.stringify(alt)}::jsonb, ${JSON.stringify(neu)}::jsonb,
          ${erlaubt}::text[], ${nachtragbar}::text[]) AS ergebnis`;
      return zeile.ergebnis;
    });

  it.each([
    ['gleiche Zeilen', { a: 1, b: null }, { a: 1, b: null }, '{}', '{}', []],
    ['nur Erlaubtes geändert', { a: 1, b: 1 }, { a: 2, b: 1 }, '{a}', '{}', []],
    [
      'nennt jede andere Spalte, sortiert',
      { c: 1, a: 1, b: 1 },
      { c: 2, a: 2, b: 2 },
      '{b}',
      '{}',
      ['a', 'c'],
    ],
    ['Nachtragen einer leeren Spalte', { a: null }, { a: 1 }, '{}', '{a}', []],
    ['Austausch einer nachgetragenen Spalte', { a: 1 }, { a: 2 }, '{}', '{a}', ['a']],
    ['Leeren einer nachgetragenen Spalte', { a: 1 }, { a: null }, '{}', '{a}', ['a']],
    ['Nachtragen ohne Eintrag', { a: null }, { a: 1 }, '{}', '{b}', ['a']],
    ['Spalte, die nur eine Seite hat', { a: 1 }, { a: 1, b: null }, '{}', '{b}', ['b']],
    ['Liste ohne Wert erlaubt nichts', { a: 1, b: null }, { a: 2, b: 2 }, null, null, ['a', 'b']],
    ['NULL in einer Liste erlaubt nichts', { a: null }, { a: 1 }, '{NULL}', '{NULL}', ['a']],
  ])('%s', async (_name, alt, neu, erlaubt, nachtragbar, erwartet) => {
    expect(await abweichungen(alt, neu, erlaubt, nachtragbar)).toEqual(erwartet);
  });

  it('ist nicht allgemein ausführbar; die App-Rolle braucht sie in ihren Triggern', async () => {
    const [recht] = await mitAdminVerbindung(
      (admin) => admin.$queryRaw<[{ alle: boolean; app: boolean; owner: boolean }]>`
        SELECT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0) AS alle,
               has_function_privilege('taxtronik_app', p.oid, 'EXECUTE') AS app,
               has_function_privilege('taxtronik_owner', p.oid, 'EXECUTE') AS owner
          FROM pg_proc p WHERE p.proname = 'festschreibung_abweichungen'`,
    );
    expect(recht).toEqual({ alle: false, app: true, owner: true });
  });
});

describe('Spalten in Triggerfunktionen', () => {
  interface Triggerfunktion {
    name: string;
    quelltext: string;
    tabellen: string[];
    spalten: string[];
  }
  const laden = () =>
    mitAdminVerbindung(
      (admin) => admin.$queryRaw<Triggerfunktion[]>`
        SELECT p.oid::regprocedure::text AS name, p.prosrc AS quelltext,
               array_agg(DISTINCT c.relname::text) AS tabellen,
               array_agg(DISTINCT a.attname::text) AS spalten
          FROM pg_trigger t
          JOIN pg_proc p ON p.oid = t.tgfoid
          JOIN pg_class c ON c.oid = t.tgrelid AND c.relnamespace = 'public'::regnamespace
          JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
         WHERE NOT t.tgisinternal
         GROUP BY p.oid, p.prosrc
         ORDER BY 1`,
    );

  /** `NEW.spalte`, `OLD."spalte"` und die Namen in den Listen der Festschreibung. */
  function genannteSpalten({ quelltext }: Triggerfunktion): string[] {
    const code = quelltext.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--.*$/gm, '');
    const felder = [...code.matchAll(/\b(?:NEW|OLD)\s*\.\s*"?([a-z_][a-z0-9_]*)"?/gi)].map(
      ([, spalte]) => spalte!,
    );
    const listen = [
      ...code.matchAll(/(?:festschreibung_abweichungen\s*\(|\berlaubt\s*:=)[^;]*;/g),
    ].flatMap(([anweisung]) =>
      [...anweisung.matchAll(/ARRAY\s*\[([^\]]*)\]/g)].flatMap(([, inhalt]) =>
        [...inhalt!.matchAll(/'([^']*)'/g)].map(([, spalte]) => spalte!),
      ),
    );
    return [...felder, ...listen];
  }

  it('jede genannte Spalte gibt es in einer Tabelle des Triggers', async () => {
    const funktionen = await laden();
    // Ohne Treffer wäre der Vergleich unten leer und bestanden.
    expect(funktionen.length).toBeGreaterThan(50);
    expect(
      funktionen
        .filter((f) => f.quelltext.includes('festschreibung_abweichungen'))
        .map((f) => f.name),
    ).toEqual(
      expect.arrayContaining(['app.invoice_protect_update()', 'app.poa_protect_integrity()']),
    );
    expect(
      funktionen.flatMap((f) =>
        [...new Set(genannteSpalten(f))]
          .filter((spalte) => !f.spalten.includes(spalte))
          .map((spalte) => `${f.name} (${f.tabellen.join(', ')}): ${spalte}`),
      ),
    ).toEqual([]);
  });

  it('erkennt einen Tippfehler in einer Liste und in einem Feldzugriff', () => {
    expect(
      genannteSpalten({
        name: '',
        tabellen: [],
        spalten: [],
        quelltext: `-- NEW.kommentar
          IF app.festschreibung_abweichungen(to_jsonb(OLD), to_jsonb(NEW), ARRAY['updatet_at']) <> '{}'
             OR NEW."statu" = 'SENT' THEN
            erlaubt := erlaubt || ARRAY['stauts'];
            schluessel := ARRAY['signerName'];`,
      }),
    ).toEqual(['statu', 'updatet_at', 'stauts']);
  });
});

it('ACCESS-TENANT-RLS-001: festgeschriebene Nachweise lassen sich nicht löschen und neu anlegen', async () => {
  const rechte = await mitAdminVerbindung(
    (admin) => admin.$queryRaw<Array<{ tabelle: string; loeschen: boolean; aendern: boolean }>>`
      SELECT t.name AS tabelle,
             has_table_privilege('taxtronik_app', 'public.' || t.name, 'DELETE, TRUNCATE') AS loeschen,
             has_any_column_privilege('taxtronik_app', 'public.' || t.name, 'UPDATE') AS aendern
        FROM unnest(ARRAY['client', 'client_assistance_case', 'client_assistance_output',
                          'client_interaction', 'dsgvo_request', 'form_submission',
                          'gwg_person_anchor', 'payroll_employee_data', 'payroll_export',
                          'payroll_intake', 'portal_inbox_message', 'portal_inbox_thread',
                          'portal_inbox_upload_batch', 'power_of_attorney', 'tax_notice',
                          'year_end_campaign', 'year_end_campaign_entry']) AS t(name)
       ORDER BY 1`,
  );
  expect(rechte).toHaveLength(17);
  expect(rechte.filter(({ loeschen }) => loeschen)).toEqual([]);
  // Geschrieben wird payroll_employee_data nur über app.payroll_guest_save.
  expect(rechte.filter(({ aendern }) => !aendern).map(({ tabelle }) => tabelle)).toEqual([
    'payroll_employee_data',
  ]);
});
