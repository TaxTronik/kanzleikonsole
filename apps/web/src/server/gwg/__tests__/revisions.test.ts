// Fachkatalog: GWG-RISK-REVIEW-001, GWG-REPRESENTATIVE-AUTHORITY-001
import { describe, expect, it } from 'vitest';
import {
  gwgBeneficialOwnerRevision,
  gwgIdentityDocumentSetRevision,
  gwgLegalEntityRevision,
  gwgPersonGeneralRevision,
  gwgRiskRevision,
} from '../revisions';

// Die Vergleichswerte stehen in offenen Formularen. Die erwarteten Texte
// stammen aus der Berechnung vor der Zusammenführung in snapshot-normalize.ts.
describe('GwG-Vergleichswerte', () => {
  it('ordnet verschachtelte Schlüssel und führt fehlende Werte als null', () => {
    expect(
      gwgRiskRevision({
        riskAnswers: { zweck: 1, änderung: undefined, Ausland: { b: [2, undefined], a: null } },
        riskScore: 3,
        riskLevel: null,
      }),
    ).toBe(
      '{"riskAnswers":{"änderung":null,"Ausland":{"a":null,"b":[2,null]},"zweck":1},"riskLevel":null,"riskScore":3}',
    );
  });

  it('ist von der Ladereihenfolge der Vertretungen unabhängig', () => {
    const rep = (id: string, position: number) => ({ id, fullName: 'Anna Muster', position });
    const source = {
      legalForm: 'GmbH',
      registerNumber: 'HRB 1',
      registerAuthority: 'Berlin',
      noRegisterEntry: false,
      representativeNames: ['Anna Muster'],
      ownershipStructureNotes: null,
    };
    const expected = gwgLegalEntityRevision({
      ...source,
      representatives: [rep('a', 0), rep('b', 1)],
    });
    expect(gwgLegalEntityRevision({ ...source, representatives: [rep('b', 1), rep('a', 0)] })).toBe(
      expected,
    );
    expect(expected).toBe(
      '{"legalForm":"GmbH","noRegisterEntry":false,"ownershipStructureNotes":null,"registerAuthority":"Berlin","registerNumber":"HRB 1","representativeNames":["Anna Muster"],"representatives":[{"fullName":"Anna Muster","id":"a","linkedBeneficialOwnerId":null,"position":0},{"fullName":"Anna Muster","id":"b","linkedBeneficialOwnerId":null,"position":1}]}',
    );
  });

  it('nimmt Datum und Anteil unabhängig von der Prisma-Darstellung', () => {
    const owner = {
      id: 'owner-1',
      fullName: 'Anna Muster',
      birthPlace: null,
      residence: 'Berlin',
      nationality: 'DE',
      isPep: false,
    };
    const fromDb = gwgBeneficialOwnerRevision({
      ...owner,
      birthDate: new Date('1980-02-03T00:00:00.000Z'),
      ownershipPct: { toString: () => '50.5' },
    });
    expect(
      gwgBeneficialOwnerRevision({ ...owner, birthDate: '1980-02-03', ownershipPct: '50.5' }),
    ).toBe(fromDb);
    expect(fromDb).toBe(
      '{"birthDate":"1980-02-03","birthPlace":null,"fullName":"Anna Muster","id":"owner-1","isPep":false,"nationality":"DE","ownershipPct":"50.5","residence":"Berlin"}',
    );
    expect(
      gwgPersonGeneralRevision({ ...owner, birthDate: new Date('1980-02-03T00:00:00.000Z') }),
    ).toBe(
      '{"birthDate":"1980-02-03","birthPlace":null,"fullName":"Anna Muster","isPep":false,"nationality":"DE","residence":"Berlin"}',
    );
  });

  it('bindet Nachweise an Datum, Zeitpunkt und Ausschnitt', () => {
    expect(
      gwgIdentityDocumentSetRevision([
        {
          id: 'doc-1',
          documentSetId: 'set-1',
          type: 'REISEPASS',
          ownerName: 'Anna Muster',
          number: 'X1',
          issuedBy: null,
          issueDate: new Date('2020-01-02T00:00:00.000Z'),
          expiryDate: '2030-01-02',
          verifiedAt: new Date('2026-07-16T12:00:00.000Z'),
          naturalClientSubjectId: null,
          beneficialOwnerSubjectId: null,
          representativeSubjectId: null,
          identityAssignmentConfirmedAt: null,
          identityAssignmentConfirmedBy: null,
          viewports: { front: { rotation: 90, page: 1 } },
        },
      ]),
    ).toBe(
      '[{"beneficialOwnerSubjectId":null,"documentId":null,"documentSetId":"set-1","expiryDate":"2030-01-02","gwgCheckId":null,"id":"doc-1","identityAssignmentConfirmedAt":null,"identityAssignmentConfirmedBy":null,"issueDate":"2020-01-02","issuedBy":null,"naturalClientSubjectId":null,"number":"X1","ownerName":"Anna Muster","representativeSubjectId":null,"type":"REISEPASS","verifiedAt":"2026-07-16T12:00:00.000Z","viewports":{"front":{"page":1,"rotation":90}}}]',
    );
  });
});
