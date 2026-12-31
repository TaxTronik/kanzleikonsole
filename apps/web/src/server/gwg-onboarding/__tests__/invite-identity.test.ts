// Fachkatalog: GWG-SELF-ONBOARDING-001, GWG-IDENTIFICATION-EVIDENCE-001
import { describe, expect, it } from 'vitest';
import {
  inviteIdentityProblems,
  naturalClientPerson,
  type InviteIdentityRow,
} from '../invite-identity';

const row = (id: string, values: Partial<InviteIdentityRow> = {}): InviteIdentityRow => ({
  id,
  type: 'PERSONALAUSWEIS',
  documentSetId: 'satz-1',
  naturalClientSubjectId: null,
  beneficialOwnerSubjectId: null,
  representativeSubjectId: null,
  supersededAt: null,
  ...values,
});
const NATURAL = { id: 'client', kind: 'NATPERS' as const, name: 'Anna Muster' };
const COMPANY = { ...NATURAL, kind: 'JURPERS' as const };
const ANNA = { id: 'o1', fullName: 'anna  muster' };
const MAX = { id: 'o2', fullName: 'Max Muster' };

describe('naturalClientPerson', () => {
  it('findet nur beim natürlichen Mandanten die eine gleichnamige Person', () => {
    expect(naturalClientPerson(NATURAL, [MAX, ANNA])).toBe(ANNA);
    expect(naturalClientPerson(COMPANY, [ANNA])).toBeNull();
    expect(naturalClientPerson(NATURAL, [MAX])).toBeNull();
    // Zwei gleichnamige Personen: Die Kanzlei entscheidet, nicht der Name.
    expect(naturalClientPerson(NATURAL, [ANNA, { ...ANNA, id: 'o3' }])).toBeNull();
  });
});

describe('inviteIdentityProblems', () => {
  const problems = (client: typeof NATURAL | typeof COMPANY, idDocuments: InviteIdentityRow[]) => [
    ...inviteIdentityProblems(client, {
      beneficialOwners: [ANNA, MAX],
      representatives: [],
      idDocuments,
    }),
  ];
  const owned = { beneficialOwnerSubjectId: 'o1' };

  it('unterscheidet mehrere Ausweise von zu vielen Dateien', () => {
    expect(problems(COMPANY, [row('a', owned), row('b', owned)])).toEqual([]);
    expect(
      problems(
        COMPANY,
        ['a', 'b', 'c'].map((id) => row(id, owned)),
      ),
    ).toEqual(['TOO_MANY_FILES']);
    const second = row('b', { ...owned, documentSetId: 'satz-2' });
    expect(problems(COMPANY, [row('a', owned), second])).toEqual(['MULTIPLE_SETS']);
    expect(problems(COMPANY, [row('a', owned), { ...second, supersededAt: new Date() }])).toEqual(
      [],
    );
  });

  it('zählt den Ausweis des natürlichen Mandanten zu der Person, die er ist', () => {
    const documents = [
      row('a', owned),
      row('b', { naturalClientSubjectId: 'client', documentSetId: 'satz-2' }),
    ];
    expect(problems(NATURAL, documents)).toEqual(['MULTIPLE_SETS']);
    expect(problems({ ...NATURAL, name: 'Erika Beispiel' }, documents)).toEqual([]);
  });
});
