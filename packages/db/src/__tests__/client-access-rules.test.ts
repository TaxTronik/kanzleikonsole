// Regeln und Policy-Leser hinter pnpm verify:client-access, ohne Datenbank.
// Fachkatalog: ACCESS-CLIENT-MODE-001

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  beschreibung,
  EIGENE_ZEILEN,
  GRUNDREGELN,
  REGELN,
  verborgenDurch,
  type Zeilenart,
  type Zugang,
} from '../../scripts/client-access-rules';
import { aufrufe } from '../../scripts/client-access-views';
import { mandantentabellen } from '../testing/schutzziel';

const wurzel = (pfad: string) => fileURLToPath(new URL(`../../../../${pfad}`, import.meta.url));
const ALLE = [...REGELN, ...EIGENE_ZEILEN, ...Object.values(GRUNDREGELN)];

describe('Regeln des Vergleichs je Person', () => {
  it('jede Regel nennt eine Quelle, die es gibt', () => {
    const katalog = new Set(
      (
        JSON.parse(readFileSync(wurzel('docs/fachkatalog/fachkatalog.json'), 'utf8')) as {
          rules: Array<{ id: string }>;
        }
      ).rules.map((r) => r.id),
    );
    const fehlend = ALLE.flatMap(({ quelle }) =>
      quelle
        .replace(/ \([^/)]*\)$/u, '')
        .split(/[;,] /u)
        .filter((teil) => !(teil.includes('/') ? existsSync(wurzel(teil)) : katalog.has(teil))),
    );
    expect(fehlend).toEqual([]);
  });

  it('jede Regel gilt für bekannte Tabellen und steht unter einer eigenen Kennung', () => {
    const bekannt = mandantentabellen();
    expect(REGELN.flatMap((r) => r.tabellen).filter((t) => !bekannt.includes(t))).toEqual([]);
    const ids = [...REGELN, ...EIGENE_ZEILEN].map((r) => r.id).concat(Object.keys(GRUNDREGELN));
    expect(new Set(ids).size).toBe(ids.length);
    expect(() => beschreibung('gibt-es-nicht')).toThrow('Unbekannte Regel');
  });

  const zugang = (anders: Partial<Zugang>): Zugang => ({
    id: 'p1',
    konto: 'STAFF',
    erlaubt: new Set(['m1']),
    leitung: false,
    rechte: new Set(),
    portalOffen: false,
    ...anders,
  });
  const art = (anders: Partial<Zeilenart>): Zeilenart => ({
    eine: ['m1'],
    alle: [],
    treffer: [],
    ...anders,
  });

  it('ein Mandant aus `eine` genügt, aus `alle` braucht es jeden', () => {
    const p = zugang({});
    expect(verborgenDurch(p, 'workflow_dependency', art({ eine: ['m1', 'm2'] }))).toBeNull();
    expect(
      verborgenDurch(p, 'client_reminder_reference', art({ eine: [], alle: ['m1', 'm2'] })),
    ).toBe('mandant');
  });

  it('Einzelrecht, Leitung und genannte Personen heben eine Regel auf', () => {
    const lohn = art({ treffer: [{ id: 'lohn-recht', personen: new Set() }] });
    expect(verborgenDurch(zugang({}), 'document', lohn)).toBe('lohn-recht');
    expect(
      verborgenDurch(zugang({ rechte: new Set(['PAYROLL_MANAGE']) }), 'document', lohn),
    ).toBeNull();
    expect(verborgenDurch(zugang({ leitung: true }), 'document', lohn)).toBeNull();
    const zeit = (person: string) =>
      art({ eine: [], treffer: [{ id: 'zeit-intern', personen: new Set([person]) }] });
    expect(verborgenDurch(zugang({}), 'time_entry', zeit('p1'))).toBeNull();
    expect(verborgenDurch(zugang({}), 'time_entry', zeit('p2'))).toBe('zeit-intern');
  });

  it('im Portal entscheiden Mandant, Portalzugang und Zustand der Zeile', () => {
    const kontakt = zugang({ konto: 'CLIENT_CONTACT', portalOffen: true });
    const entwurf = art({ treffer: [{ id: 'rechnung-entwurf', personen: new Set() }] });
    expect(verborgenDurch(kontakt, 'invoice', art({}))).toBeNull();
    expect(verborgenDurch(kontakt, 'invoice', entwurf)).toBe('rechnung-entwurf');
    expect(verborgenDurch(kontakt, 'invoice', art({ eine: ['m2'] }))).toBe('fremder-mandant');
    expect(verborgenDurch(kontakt, 'document', art({ eine: [] }))).toBe('kanzleiintern');
    expect(verborgenDurch(kontakt, 'time_entry', art({}))).toBe('nicht-im-portal');
    expect(verborgenDurch({ ...kontakt, portalOffen: false }, 'invoice', art({}))).toBe(
      'portal-ruht',
    );
    // Unterschrieben wird über den Signaturlink, nicht mit der Anmeldung im Portal.
    expect(verborgenDurch(kontakt, 'power_of_attorney', art({}))).toBe('nicht-im-portal');
  });
});

describe('aufrufe: Was eine Policy nur einmal je Abfrage fragt', () => {
  it('erkennt feste Aufrufe, auch mit Unterabfrage, Umwandlung und Schachtelung', () => {
    expect(
      aufrufe(`((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND
        (client_id <> ALL (( SELECT app.client_scope_list() AS client_scope_list)::uuid[])))`),
    ).toEqual({ werte: ['app.current_tenant_id()', 'app.client_scope_list()'], jeZeile: [] });
    const recht = `app.staff_has_permission(( SELECT app.current_actor_id() AS current_actor_id), 'X)'::text, true)`;
    expect(aufrufe(`(${recht} OR false)`)).toEqual({ werte: [recht], jeZeile: [] });
    expect(aufrufe(`(NULLIF(current_setting('app.x'::text, true), ''::text) IS NULL)`)).toEqual({
      werte: [`current_setting('app.x'::text, true)`],
      jeZeile: [],
    });
  });

  it('meldet Aufrufe mit Werten der Zeile, samt fester Aufrufe darin', () => {
    expect(aufrufe('app.can_access(app.current_actor_id(), client_id)')).toEqual({
      werte: ['app.current_actor_id()'],
      jeZeile: ['app.can_access'],
    });
    expect(aufrufe('app.gehoert(( SELECT t.id FROM t))').jeZeile).toEqual(['app.gehoert']);
    expect(() => aufrufe('app.offen((1)')).toThrow('Klammer');
  });
});
