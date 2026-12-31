// Fachkatalog: ACCESS-CLIENT-MODE-001
import { describe, expect, it } from 'vitest';
import { visibleClientsWhere, withVisibleClients } from '../access';

const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
const restricted = {
  responsibilities: {
    some: { staffId: 's1', role: { in: ['BERUFSTRAEGER' as const, 'HAUPTBEARBEITER' as const] } },
  },
};

describe('Zeiterfassungsseite — RESTRICTED-Filter', () => {
  it('prüft nur die referenzierten Mandanten gegen die Sichtbarkeitsregel', () => {
    expect(visibleClientsWhere(ids, restricted)).toEqual({
      AND: [{ id: { in: ids } }, restricted],
    });
  });

  const entries = [
    { id: 'a', clientId: ids[0]! },
    { id: 'b', clientId: ids[1]! },
    { id: 'c', clientId: null },
  ];
  const visible = (clientAccess: object, known: string[]) =>
    withVisibleClients(entries, clientAccess, new Set(known)).map((e) => e.id);

  it('behält nur Einträge sichtbarer Mandanten und interne Zeiten', () => {
    expect(visible(restricted, [ids[0]!])).toEqual(['a', 'c']);
    // Auch wenn die Datenbank den gesperrten Mandanten gar nicht erst nennt.
    expect(visible(restricted, [])).toEqual(['c']);
  });

  it('sperrt für Admin/Partner (Regel `{}`) nichts', () => {
    expect(visible({}, [])).toEqual(['a', 'b', 'c']);
  });
});
