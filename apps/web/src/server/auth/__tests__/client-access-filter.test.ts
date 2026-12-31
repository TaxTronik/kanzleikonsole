// Fachkatalog: ACCESS-CLIENT-MODE-001
// Reine Form der Filter; welche Zeilen sie sichtbar lassen, belegt
// client-access-filter-db.test.ts.
import { describe, expect, it } from 'vitest';
import {
  clientAccessFilter,
  clientsAmong,
  optionalClientAccessFilter,
  withClientAccess,
} from '../client-access-filter';

const restricted = {
  responsibilities: {
    some: { staffId: 's1', role: { in: ['BERUFSTRAEGER' as const, 'HAUPTBEARBEITER' as const] } },
  },
};
const open = { OR: [{ vertraulich: false }, restricted] };

describe('clientAccessFilter (Pflicht-Mandant)', () => {
  it('setzt für Admin/Partner (Regel `{}`) oder fehlende Regel keine Bedingung', () => {
    expect(clientAccessFilter({})).toEqual({});
    expect(clientAccessFilter(undefined)).toEqual({});
  });

  it('filtert über die Relation', () => {
    expect(clientAccessFilter(open)).toEqual({ client: open });
    expect(clientAccessFilter(restricted)).toEqual({ client: restricted });
  });

  it('verbindet weitere Mandantenbedingungen im selben Schlüssel per AND', () => {
    const mine = { responsibilities: { some: { staffId: 's1' } } };
    expect(clientAccessFilter(open, mine)).toEqual({ client: { AND: [open, mine] } });
    // Admin/Partner: nur die Seitenbedingung, leere Teile entfallen.
    expect(clientAccessFilter({}, mine, {}, undefined)).toEqual({ client: mine });
  });
});

describe('withClientAccess (Bedingungen samt Filter)', () => {
  const mine = { responsibilities: { some: { staffId: 's1' } } };

  it('lässt die Bedingungen für Admin/Partner, wie sie sind', () => {
    const where = { status: 'OPEN' };
    expect(withClientAccess(where, {})).toBe(where);
    expect(withClientAccess(where, undefined, {}, undefined)).toBe(where);
  });

  it.each([{ in: ['c1'] }, { in: [] }, { notIn: ['c9'] }, { notIn: [] }])(
    'prüft eine ID-Liste direkt an client_id: %j',
    (id) => {
      expect(withClientAccess({ status: 'OPEN' }, { id })).toEqual({
        AND: [{ status: 'OPEN' }, { clientId: id }],
      });
      expect(withClientAccess({}, { id }, mine)).toEqual({
        AND: [{}, { clientId: id }, { client: mine }],
      });
    },
  );

  it.each([
    [open],
    [restricted],
    [{ id: 'c1' }],
    [{ id: { in: ['c1'], notIn: ['c2'] } }],
    [{ id: { in: ['c1'], not: 'c1' } }],
    [{ id: { in: ['c1'] }, vertraulich: false }],
  ])('behält jede andere Regel vollständig als Relationsfilter: %j', (access) => {
    expect(withClientAccess({}, access)).toEqual({ AND: [{}, { client: access }] });
    expect(withClientAccess({}, access, mine)).toEqual({
      AND: [{}, { client: { AND: [access, mine] } }],
    });
  });

  it('überschreibt weder clientId, client noch AND der Seite', () => {
    const where = { clientId: 'c2', client: mine, AND: [{ status: 'OPEN' }] };
    expect(withClientAccess(where, { id: { in: ['c1'] } })).toEqual({
      AND: [where, { clientId: { in: ['c1'] } }],
    });
  });
});

describe('clientsAmong (einzelne Mandanten)', () => {
  it.each([
    [{ in: ['c1', 'c3'] }, ['c1']],
    [{ in: [] }, []],
    [{ notIn: ['c1'] }, ['c2']],
    [{ notIn: [] }, ['c1', 'c2']],
  ])('schneidet die ID-Liste %j vor der Abfrage zu', (id, erwartet) => {
    expect(clientsAmong(['c1', 'c2'], { id })).toEqual({ id: { in: erwartet } });
  });

  it.each([restricted, open, { id: { in: ['c1'] }, vertraulich: false }])(
    'überlässt andere Regeln der Datenbank: %j',
    (access) => {
      expect(clientsAmong(['c1'], access)).toEqual({ AND: [{ id: { in: ['c1'] } }, access] });
    },
  );
});

describe('optionalClientAccessFilter (nullable clientId)', () => {
  it('prüft eine ID-Liste direkt an client_id', () => {
    expect(optionalClientAccessFilter({ id: { in: ['c1'] } })).toEqual({
      OR: [{ clientId: null }, { clientId: { in: ['c1'] } }],
    });
  });

  it('behält Datensätze ohne Mandantenbezug', () => {
    expect(optionalClientAccessFilter(restricted)).toEqual({
      OR: [{ clientId: null }, { client: restricted }],
    });
  });

  it('setzt für Admin/Partner keine Bedingung', () => {
    expect(optionalClientAccessFilter({})).toEqual({});
    expect(optionalClientAccessFilter(undefined)).toEqual({});
  });
});
