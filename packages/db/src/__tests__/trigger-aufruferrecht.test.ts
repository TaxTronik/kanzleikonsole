// =============================================================================
// Kein Trigger übersieht still, was eine Policy verbirgt (Umbauplan Etappe 3)
// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Rot wird der Test, wenn eine Triggerfunktion mit Aufruferrecht eine geschützte Tabelle
// anspricht und in testing/aufruferrecht.ts nicht oder mit anderen Tabellen steht. Was die
// Trigger bei verborgenen Zeilen tun, prüft verborgene-zeilen.test.ts.
// =============================================================================

import { beforeAll, describe, expect, it } from 'vitest';
import { mitAdminVerbindung } from '../testing/admin-verbindung';
import {
  AUFRUFERRECHT,
  aufruferrecht,
  nurBefehle,
  type Funktionstext,
} from '../testing/aufruferrecht';
import { SCHUTZKLASSEN } from '../testing/schutzklassen';

const GESCHUETZT = new Set(
  Object.entries(SCHUTZKLASSEN)
    .filter(([, [klasse]]) => ['MANDANT', 'PERSON', 'LEITUNG'].includes(klasse))
    .map(([tabelle]) => tabelle),
);

describe('Triggerfunktionen und Zeilenschutz', () => {
  let funktionen: Funktionstext[];
  beforeAll(async () => {
    funktionen = await mitAdminVerbindung(
      (admin) => admin.$queryRaw<Funktionstext[]>`
        SELECT p.pronamespace::regnamespace || '.' || p.proname AS name,
               p.prorettype = 'trigger'::regtype AS trigger,
               p.prosecdef AS eigentuemerrecht, p.prosrc AS text
          FROM pg_proc p
          JOIN pg_language l ON l.oid = p.prolang AND l.lanname IN ('plpgsql', 'sql')
         WHERE p.pronamespace IN ('app'::regnamespace, 'public'::regnamespace)`,
    );
  });

  it('jede mit Aufruferrecht steht mit Grund und Tabellen in der Liste', () => {
    const eingetragen = AUFRUFERRECHT.flatMap(({ funktionen: f }) => Object.entries(f));
    expect(new Set(eingetragen.map(([name]) => name)).size).toBe(eingetragen.length);
    expect(aufruferrecht(funktionen, GESCHUETZT)).toEqual(Object.fromEntries(eingetragen));
  });

  it('keine mit Eigentümerrecht prüft CURRENT_USER', () => {
    const offen = funktionen.filter(
      (f) =>
        f.trigger &&
        f.eigentuemerrecht &&
        /\b(current_user|current_role)\b/i.test(nurBefehle(f.text)),
    );
    expect(offen.map((f) => f.name)).toEqual([]);
  });

  // Eine Tabelle in zusammengesetztem SQL fände die Suche nicht.
  it('keine mit Aufruferrecht setzt SQL zusammen', () => {
    const offen = funktionen.filter(
      (f) => f.trigger && !f.eigentuemerrecht && /\bexecute\b/i.test(nurBefehle(f.text)),
    );
    expect(offen.map((f) => f.name)).toEqual([]);
  });
});

describe('Suche nach Tabellen', () => {
  const funktion = (name: string, text: string, eigentuemerrecht = false): Funktionstext => ({
    name,
    trigger: name.endsWith('guard'),
    eigentuemerrecht,
    text,
  });
  const suche = (...liste: Funktionstext[]) =>
    aufruferrecht(liste, new Set(['client', 'document']));

  it('findet Namen mit und ohne Schema und über Hilfsfunktionen', () => {
    expect(
      suche(
        funktion('app.a_guard', `SELECT 1 FROM public."client" c, document WHERE c.id = NEW.id`),
        funktion('app.b_guard', 'RETURN app.helfer(NEW.id)'),
        funktion('app.helfer', 'SELECT 1 FROM client'),
      ),
    ).toEqual({ 'app.a_guard': 'client, document', 'app.b_guard': 'client' });
  });

  it('liest mit, was ein Trigger im Portal über die Sichten liest, sonst kein EXECUTE', () => {
    const ueberSichten = `EXECUTE format($q$SELECT 1 FROM %1$I.document d JOIN %1$I.client c
      ON c.id = $1$q$, app.read_schema()) INTO x USING NEW.id;`;
    expect(suche(funktion('app.a_guard', ueberSichten))).toEqual({
      'app.a_guard': 'client, document',
    });
    expect(nurBefehle(ueberSichten)).not.toMatch(/execute/i);
    expect(nurBefehle(`EXECUTE format('SELECT 1 FROM %I.client', schema)`)).toMatch(/execute/i);
  });

  it('übergeht Kommentare, Zeichenketten, Spalten und Funktionen mit Eigentümerrecht', () => {
    expect(
      suche(
        funktion('app.a_guard', `-- client\n IF TG_TABLE_NAME = 'client' THEN x := NEW.client;`),
        funktion('app.b_guard', 'SELECT 1 FROM client', true),
        funktion('app.c_guard', 'RETURN app.helfer(NEW.id)'),
        funktion('app.helfer', 'SELECT 1 FROM client', true),
      ),
    ).toEqual({});
  });
});
