// Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001, GWG-SELF-ONBOARDING-001
import { describe, expect, it } from 'vitest';
import { previousIdentityDocuments, type PreviousIdentityDocument } from '../previous-identity';

const identity = (
  id: string,
  subject: Partial<PreviousIdentityDocument>,
): PreviousIdentityDocument => ({
  id,
  documentId: `datei-${id}`,
  documentSetId: `satz-${id}`,
  type: 'PERSONALAUSWEIS',
  notes: null,
  viewports: null,
  naturalClientSubjectId: null,
  beneficialOwnerSubjectId: null,
  representativeSubjectId: null,
  identityAssignmentConfirmedAt: null,
  identityAssignmentConfirmedBy: null,
  verifiedAt: null,
  supersededAt: null,
  ...subject,
});
const ids = (result: Map<string, PreviousIdentityDocument[]>) =>
  Object.fromEntries([...result].map(([person, rows]) => [person, rows.map((row) => row.id)]));

const ANNA = { id: 'o1', fullName: 'Anna Muster' };
const DOUBLE_ROLE = {
  owners: [ANNA],
  representatives: [{ id: 'r1', fullName: 'Anna Muster', linkedBeneficialOwnerId: 'o1' }],
};

describe('previousIdentityDocuments', () => {
  it('findet den Ausweis einer Doppelrolle unter beiden IDs', () => {
    for (const subject of [{ beneficialOwnerSubjectId: 'o1' }, { representativeSubjectId: 'r1' }]) {
      expect(
        ids(
          previousIdentityDocuments([identity('a', subject)], DOUBLE_ROLE, {
            owners: [{ localId: 'o1', fullName: 'anna  muster' }],
            representatives: [{ localId: 'neu', fullName: 'x', linkedOwnerLocalId: 'o1' }],
            naturalClientLocalId: null,
          }),
        ),
      ).toEqual({ o1: ['a'] });
    }
  });

  it('behält ihn bei der Person, wenn sie nur noch eine der Rollen hat', () => {
    const documents = [identity('a', { representativeSubjectId: 'r1' })];
    expect(
      ids(
        previousIdentityDocuments(documents, DOUBLE_ROLE, {
          owners: [{ localId: 'o1', fullName: 'Anna Muster' }],
          representatives: [{ localId: 'r1', fullName: 'Max Muster', linkedOwnerLocalId: null }],
          naturalClientLocalId: null,
        }),
      ),
    ).toEqual({ o1: ['a'], r1: [] });
    expect(
      ids(
        previousIdentityDocuments(
          [identity('b', { beneficialOwnerSubjectId: 'o1' })],
          DOUBLE_ROLE,
          {
            owners: [{ localId: 'neu', fullName: 'Max Muster' }],
            representatives: [{ localId: 'r1', fullName: 'Anna Muster', linkedOwnerLocalId: null }],
            naturalClientLocalId: null,
          },
        ),
      ),
    ).toEqual({ neu: [], r1: ['b'] });
  });

  it('lässt ihn bei seiner ID, wenn beide Einträge getrennt weiterbestehen', () => {
    expect(
      ids(
        previousIdentityDocuments(
          [
            identity('a', { representativeSubjectId: 'r1' }),
            identity('b', { beneficialOwnerSubjectId: 'o1' }),
          ],
          DOUBLE_ROLE,
          {
            owners: [{ localId: 'o1', fullName: 'Anna Muster' }],
            representatives: [{ localId: 'r1', fullName: 'Anna Muster', linkedOwnerLocalId: null }],
            naturalClientLocalId: null,
          },
        ),
      ),
    ).toEqual({ o1: ['b'], r1: ['a'] });
  });

  it('fasst zwei bisher getrennte Einträge zusammen, die jetzt eine Person sind', () => {
    expect(
      ids(
        previousIdentityDocuments(
          [
            identity('a', { beneficialOwnerSubjectId: 'o1' }),
            identity('b', { representativeSubjectId: 'r1' }),
          ],
          {
            owners: [ANNA],
            representatives: [{ id: 'r1', fullName: 'Anna Muster', linkedBeneficialOwnerId: null }],
          },
          {
            owners: [{ localId: 'o1', fullName: 'Anna Muster' }],
            representatives: [{ localId: 'r1', fullName: 'Anna Muster', linkedOwnerLocalId: 'o1' }],
            naturalClientLocalId: null,
          },
        ),
      ),
    ).toEqual({ o1: ['a', 'b'] });
  });

  it('übergeht andere Personen, andere Nachweise und nicht zugeordnete Ausweise', () => {
    expect(
      ids(
        previousIdentityDocuments(
          [
            identity('a', { beneficialOwnerSubjectId: 'o1' }),
            identity('b', { beneficialOwnerSubjectId: 'o1', type: 'SONSTIGES' }),
            identity('c', {}),
          ],
          { owners: [ANNA], representatives: [] },
          {
            owners: [{ localId: 'o1', fullName: 'Erika Beispiel' }],
            representatives: [],
            naturalClientLocalId: null,
          },
        ),
      ),
    ).toEqual({ o1: [] });
  });

  it('nennt auch abgelöste Ausweise und den des natürlichen Mandanten', () => {
    const documents = [
      identity('a', { beneficialOwnerSubjectId: 'o1', supersededAt: new Date() }),
      identity('b', { naturalClientSubjectId: 'client' }),
    ];
    const submitted = {
      owners: [
        { localId: 'neu', fullName: 'Max Muster' },
        { localId: 'o1', fullName: 'Anna Muster' },
      ],
      representatives: [],
    };
    const people = { owners: [ANNA], representatives: [] };
    const forClient = (naturalClientLocalId: string | null) =>
      ids(previousIdentityDocuments(documents, people, { ...submitted, naturalClientLocalId }));
    expect(forClient('o1')).toEqual({ neu: [], o1: ['a', 'b'] });
    expect(forClient(null)).toEqual({ neu: [], o1: ['a'] });
  });
});
