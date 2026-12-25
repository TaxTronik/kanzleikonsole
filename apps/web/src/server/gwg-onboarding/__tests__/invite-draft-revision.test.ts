import { describe, expect, it } from 'vitest';
import {
  gwgInviteClientBaselineHash,
  gwgInviteDraftRevisionHash,
  isBoundGwgInviteDraftRevision,
  type GwgInviteDraftRevisionSource,
} from '../invite-draft-revision';

function source(scanStatus: string, scanCompletedAt: Date | null): GwgInviteDraftRevisionSource {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    tenantId: '22222222-2222-4222-8222-222222222222',
    clientId: '33333333-3333-4333-8333-333333333333',
    status: 'DRAFT',
    changeScope: 'ROUTINE',
    predecessorCheckId: null,
    riskLevel: null,
    riskScore: null,
    riskBreakdown: null,
    riskAnswers: null,
    validUntil: null,
    verifiedAt: null,
    verifiedBy: null,
    rejectedReason: null,
    notes: null,
    legalForm: 'GbR',
    registerNumber: null,
    registerAuthority: null,
    noRegisterEntry: true,
    representativeNames: ['Rita Rolle'],
    ownershipStructureNotes: 'Direkt',
    identityAssignmentRequired: true,
    reviewSubmittedAt: null,
    reviewSubmittedBy: null,
    destroyedAt: null,
    createdAt: new Date('2026-07-16T00:00:00.000Z'),
    updatedAt: new Date('2026-07-16T00:00:00.000Z'),
    client: {
      id: '33333333-3333-4333-8333-333333333333',
      tenantId: '22222222-2222-4222-8222-222222222222',
      kind: 'PERSGES',
      name: 'Revision GbR',
      street: 'Musterweg 1',
      postalCode: '10115',
      city: 'Berlin',
      countryIso: 'DE',
      vatId: null,
    },
    beneficialOwners: [],
    representatives: [],
    idDocuments: [
      {
        id: '44444444-4444-4444-8444-444444444444',
        gwgCheckId: '11111111-1111-4111-8111-111111111111',
        documentSetId: '55555555-5555-4555-8555-555555555555',
        documentId: '66666666-6666-4666-8666-666666666666',
        type: 'GESELLSCHAFTSVERTRAG',
        ownerName: 'Revision GbR',
        number: null,
        issuedBy: null,
        issueDate: null,
        expiryDate: null,
        verifiedAt: null,
        naturalClientSubjectId: null,
        beneficialOwnerSubjectId: null,
        representativeSubjectId: null,
        identityAssignmentConfirmedAt: null,
        identityAssignmentConfirmedBy: null,
        notes: null,
        createdAt: new Date('2026-07-16T00:00:00.000Z'),
        updatedAt: new Date('2026-07-16T00:00:00.000Z'),
        document: {
          id: '66666666-6666-4666-8666-666666666666',
          title: 'Gesellschaftsvertrag.pdf',
          clientId: '33333333-3333-4333-8333-333333333333',
          classification: 'GWG_EVIDENCE',
          deletedAt: null,
          gwgDestructionRequestedAt: null,
          gwgDestroyedAt: null,
          versions: [
            {
              id: '77777777-7777-4777-8777-777777777777',
              versionNo: 1,
              sha256: Buffer.alloc(32, 7),
              sizeBytes: 123n,
              // Zusätzliche Prisma-Felder simulieren den erwartbaren
              // Scanner-Übergang; die Revision darf sie nicht einbeziehen.
              scanStatus,
              scanCompletedAt,
            },
          ],
        },
      },
    ],
  } as unknown as GwgInviteDraftRevisionSource;
}

function withRepresentative(
  change: Partial<GwgInviteDraftRevisionSource['representatives'][number]>,
): GwgInviteDraftRevisionSource {
  return {
    ...source('CLEAN', new Date('2026-07-16T12:00:00.000Z')),
    representatives: [
      {
        id: '99999999-9999-4999-8999-999999999999',
        gwgCheckId: '11111111-1111-4111-8111-111111111111',
        fullName: 'Anna Muster',
        birthDate: new Date('1980-02-03T00:00:00.000Z'),
        birthPlace: 'Berlin',
        residence: 'Musterweg 1, 10115 Berlin, DE',
        nationality: 'DE',
        isPep: false,
        position: 0,
        linkedBeneficialOwnerId: null,
        personAnchorId: null,
        identityAssistedFields: [],
        createdAt: new Date('2026-07-16T00:00:00.000Z'),
        updatedAt: new Date('2026-07-16T00:00:00.000Z'),
        ...change,
      },
    ],
  };
}

describe('GwG-Invite-DRAFT-Revision', () => {
  it('GWG-SELF-ONBOARDING-001: Ausschnittänderungen invalidieren die Einladung', () => {
    const initial = source('CLEAN', new Date());
    const cropped = source('CLEAN', new Date());
    cropped.idDocuments[0]!.viewports = { front: { page: 1, rotation: 90 } };
    expect(gwgInviteDraftRevisionHash(cropped)).not.toBe(gwgInviteDraftRevisionHash(initial));
  });
  it('GWG-SELF-ONBOARDING-001: reine Steueränderungen beeinflussen die Bindung nicht', () => {
    const initial = source('CLEAN', new Date());
    const taxChange = { ...initial, client: { ...initial.client, vatId: 'DE999999999' } };
    expect(gwgInviteDraftRevisionHash(taxChange)).toBe(gwgInviteDraftRevisionHash(initial));
  });
  it.each([
    { birthDate: new Date('1981-02-03T00:00:00.000Z') },
    { birthPlace: 'Potsdam' },
    { residence: 'Musterweg 2, 14467 Potsdam, DE' },
    { nationality: 'AT' },
    { isPep: true },
  ])(
    'GWG-SELF-ONBOARDING-001: geänderte Angaben einer Vertretung invalidieren die Einladung (%o)',
    (change) => {
      const initial = withRepresentative({});
      const edited = withRepresentative(change);
      const bound = gwgInviteDraftRevisionHash(initial);
      expect(isBoundGwgInviteDraftRevision(initial, bound)).toBe(true);
      expect(isBoundGwgInviteDraftRevision(edited, bound)).toBe(false);
    },
  );

  it('GWG-SELF-ONBOARDING-001: eine vor der Erweiterung ausgestellte Einladung bleibt gebunden', () => {
    // Von der vorigen Fassung (v2, ohne die Angaben der Vertretungen) berechnet.
    const bound = '739bcdee8205b9baacf29fe8d6b669bbaecb2ad5ed8362b65a8b88b4350e84bb';
    expect(isBoundGwgInviteDraftRevision(withRepresentative({}), bound)).toBe(true);
    expect(
      isBoundGwgInviteDraftRevision(withRepresentative({ fullName: 'Max Muster' }), bound),
    ).toBe(false);
  });

  it('GWG-SELF-ONBOARDING-001: gespeicherte Bindungen der aktuellen Fassung bleiben gültig', () => {
    // Die Werte stehen in offenen Einladungen (bis zu 14 Tage) in der Datenbank.
    // Eine andere Berechnung braucht deshalb eine neue Fassungsnummer.
    expect(gwgInviteDraftRevisionHash(withRepresentative({}))).toBe(
      '3a9989ac2aeace12590643f4d27536e3a072a763552a550ce619dbfe7fbdb6aa',
    );
    expect(gwgInviteClientBaselineHash(source('CLEAN', null).client)).toBe(
      '7220716be53dfc50fc296a0d445c9e3621e4391c87b668f6226a3e34e208adb0',
    );
  });

  it('GWG-SELF-ONBOARDING-001: ein abgelöster Nachweis invalidiert die Einladung', () => {
    const superseded = source('CLEAN', new Date());
    superseded.idDocuments[0]!.supersededAt = new Date('2026-07-16T12:00:00.000Z');
    expect(gwgInviteDraftRevisionHash(superseded)).not.toBe(
      gwgInviteDraftRevisionHash(source('CLEAN', new Date())),
    );
  });

  it('bleibt bei PENDING → CLEAN derselben Dateiversion stabil', () => {
    const pending = source('PENDING', null);
    const clean = source('CLEAN', new Date('2026-07-16T12:00:00.000Z'));

    expect(gwgInviteDraftRevisionHash(clean)).toBe(gwgInviteDraftRevisionHash(pending));
  });

  it('ändert sich bei einer neuen stabilen Dateiversion oder Kanzleiänderung', () => {
    const initial = source('CLEAN', new Date());
    const newVersion = source('CLEAN', new Date());
    newVersion.idDocuments[0]!.document!.versions[0]!.id = '88888888-8888-4888-8888-888888888888';
    const editedClient = source('CLEAN', new Date());
    editedClient.client.countryIso = 'FR';

    expect(gwgInviteDraftRevisionHash(newVersion)).not.toBe(gwgInviteDraftRevisionHash(initial));
    expect(gwgInviteDraftRevisionHash(editedClient)).not.toBe(gwgInviteDraftRevisionHash(initial));
  });
});
