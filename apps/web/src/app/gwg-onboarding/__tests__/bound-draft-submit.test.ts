// Fachkatalog: DSGVO-CONSENT-SNAPSHOT-001, GWG-SELF-ONBOARDING-001
import { createHash } from 'node:crypto';
import { mitLesedienst } from '@taxtronik/lesedienst/testing';
import { PDFDocument } from 'pdf-lib';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { consentForNewDeclaration } from '@/server/privacy/consent';
import { checkRateLimit } from '@/server/rate-limit';
import { fullIdentityViewport } from '@/lib/gwg/identity-viewport';

const m = vi.hoisted(() => ({
  inviteFindFirst: vi.fn(),
  withSystemContext: vi.fn(),
  claimInvite: vi.fn(),
  resolveBound: vi.fn(),
  renderNotice: vi.fn(),
  resolveConsent: vi.fn(),
  evidenceRecord: vi.fn(),
  notifyMany: vi.fn(),
  ensureGwgRootFolder: vi.fn(),
  ensureGwgPersonFolder: vi.fn(),
  lockEvidence: vi.fn(),
  logError: vi.fn(),
  fetchVerifiedObjectBytes: vi.fn(),
}));

vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock('@taxtronik/storage', () => ({
  prepareBytesCommitWithTier: vi.fn(),
  commitPreparedBytes: vi.fn(),
  deleteObjectVersion: vi.fn(),
  fetchVerifiedObjectBytes: m.fetchVerifiedObjectBytes,
  StoredObjectError: class StoredObjectError extends Error {},
  MAX_UPLOAD_BYTES: 25 * 1024 * 1024,
}));
vi.mock('@taxtronik/db', () => ({ withSystemContext: m.withSystemContext }));
vi.mock('@/server/container', () => ({ evidenceService: { record: m.evidenceRecord } }));
vi.mock('@/server/documents/upload-helpers', () => ({
  createPendingDocumentWithVersion: vi.fn(),
  finalizePendingDocumentVersion: vi.fn(),
}));
vi.mock('@/server/auth/rbac', async () => ({
  // F-03: echtes Fehler-Mapping statt Nachbau (toActionError, Fehlerklassen).
  ...(await import('@/server/actions/to-action-error')),
}));
vi.mock('@/server/gwg-onboarding/service', () => ({
  expireOpenInviteIfDue: vi.fn(),
  GENERIC_TOKEN_ERROR: 'Einladung ungültig oder nicht mehr verfügbar.',
  hashInviteToken: () => 'token-hash',
  prismaOwner: { gwgOnboardingInvite: { findFirst: m.inviteFindFirst } },
}));
vi.mock('@/server/rate-limit', () => ({
  checkRateLimit: vi.fn(async () => ({ ok: true })),
  checkIpOrGlobalLimit: vi.fn(async () => ({ ok: true })),
  getClientIp: () => '192.0.2.1',
}));
vi.mock('@/server/logger', () => ({ log: { error: m.logError, warn: vi.fn() } }));
vi.mock('@/server/notifications/service', () => ({ notifyMany: m.notifyMany }));
vi.mock('@/server/privacy/consent-catalog', () => ({
  ConsentDisplayChangedError: class ConsentDisplayChangedError extends Error {},
  RequiredConsentOptionsError: class RequiredConsentOptionsError extends Error {},
  resolveConsentSelectionsTx: m.resolveConsent,
}));
vi.mock('@/server/privacy/catalog-lock', () => ({ lockConsentCatalogTx: vi.fn() }));
vi.mock('@/server/privacy/consent-display', () => ({
  CONSENT_DISPLAY_CHANGED_MESSAGE: 'Anzeige geändert.',
}));
vi.mock('@/server/privacy/service', () => ({ renderNoticeForTenantTx: m.renderNotice }));
vi.mock('@/server/gwg/reverification', () => ({ startFreshGwgReviewTx: vi.fn() }));
vi.mock('@/server/gwg/evidence-documents', () => ({
  lockCleanGwgEvidenceDocumentsTx: m.lockEvidence,
}));
vi.mock('@/server/gwg-onboarding/invite-lifecycle', () => ({
  claimCurrentGwgInviteSubmitTx: m.claimInvite,
  revalidateOpenGwgInviteRevisionTx: vi.fn(),
}));
vi.mock('@/server/gwg-onboarding/bound-review', () => ({
  canStartUnboundGwgInviteTx: vi.fn(),
  resolveBoundGwgInviteDraftTx: m.resolveBound,
}));
vi.mock('@/server/gwg/document-folders', () => ({
  ensureGwgRootFolderTx: m.ensureGwgRootFolder,
  ensureGwgPersonFolderTx: m.ensureGwgPersonFolder,
}));

import { submitOnboardingAction } from '../actions';
import { IdentitySourceStorageError } from '@/server/gwg/identity-source';

const CHECK_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OWNER_ONE = '11111111-1111-4111-8111-111111111111';
const OWNER_TWO = '22222222-2222-4222-8222-222222222222';
const REP_ONE = '33333333-3333-4333-8333-333333333333';
const REP_TWO = '44444444-4444-4444-8444-444444444444';
const DOCUMENT_IDS = [
  '51111111-1111-4111-8111-111111111111',
  '52222222-2222-4222-8222-222222222222',
  '53333333-3333-4333-8333-333333333333',
  '54444444-4444-4444-8444-444444444444',
  '55555555-5555-4555-8555-555555555555',
  '56666666-6666-4666-8666-666666666666',
  '57777777-7777-4777-8777-777777777777',
] as const;
const versionFor = (documentId: string) => documentId.replace(/^5/, '9');

function owner(
  localId: string,
  name: string,
  front: string,
  back: string,
  idType: 'PERSONALAUSWEIS' | 'REISEPASS' = 'PERSONALAUSWEIS',
) {
  return {
    localId,
    identityAssistedFields: [],
    fullName: name,
    birthDate: '1980-01-01',
    birthPlace: 'Berlin',
    nationality: 'DE',
    street: 'Musterweg 1',
    postalCode: '10115',
    city: 'Berlin',
    countryIso: 'DE',
    sharePercent: '50',
    isPep: false,
    idType,
    idNumber: 'ID-1',
    idIssuedBy: 'Berlin',
    idIssueDate: '2025-01-01',
    idExpiryDate: '2035-01-01',
    idFrontDocumentId: front,
    idBackDocumentId: back,
    idFrontViewport: fullIdentityViewport(versionFor(front), 'front'),
    idBackViewport: fullIdentityViewport(versionFor(back), 'back'),
  };
}

function validSubmission(): Parameters<typeof submitOnboardingAction>[0] {
  return {
    token: 'valid-looking-token',
    draftRevision: 2,
    master: {
      companyName: 'Muster GbR',
      street: 'Musterweg 1',
      postalCode: '10115',
      city: 'Berlin',
      countryIso: 'DE',
    },
    legalEntity: { noRegisterEntry: true },
    owners: [
      {
        ...owner(OWNER_ONE, 'Erika Eins', DOCUMENT_IDS[0], DOCUMENT_IDS[1]),
        identityAssistedFields: ['fullName', 'idNumber', 'fullName'],
      },
      owner(OWNER_TWO, 'Peter Zwei', DOCUMENT_IDS[2], DOCUMENT_IDS[3], 'REISEPASS'),
    ],
    representatives: [
      {
        localId: REP_ONE,
        // Doppelrolle: eigene Angaben gibt es nicht, also auch keine Herkunft.
        identityAssistedFields: ['idNumber'],
        fullName: 'Erika Eins',
        linkedOwnerLocalId: OWNER_ONE,
        idType: 'PERSONALAUSWEIS',
        idNumber: '',
        idIssuedBy: '',
        idIssueDate: '',
        idExpiryDate: '',
        idFrontDocumentId: null,
        idBackDocumentId: null,
      },
      {
        localId: REP_TWO,
        identityAssistedFields: ['idIssuedBy'],
        fullName: 'Rita Vertretung',
        linkedOwnerLocalId: null,
        idType: 'PERSONALAUSWEIS',
        idNumber: 'ID-2',
        idIssuedBy: 'Berlin',
        idIssueDate: '2025-01-01',
        idExpiryDate: '2035-01-01',
        idFrontDocumentId: DOCUMENT_IDS[4],
        idBackDocumentId: DOCUMENT_IDS[5],
        idFrontViewport: fullIdentityViewport(versionFor(DOCUMENT_IDS[4]), 'front'),
        idBackViewport: fullIdentityViewport(versionFor(DOCUMENT_IDS[5]), 'back'),
      },
    ],
    extraDocuments: [{ documentId: DOCUMENT_IDS[6], type: 'GESELLSCHAFTSVERTRAG' }],
    consent: {
      noticeAcknowledged: true,
      signedByName: 'Erika Eins',
      selections: consentForNewDeclaration(),
      displayRevision: 'a'.repeat(64),
    },
  };
}

/** Zwischenstand, auf dem die Einreichung aufbaut (Revision 2). */
const DRAFT_PAYLOAD = {
  version: 1,
  step: 3,
  reached: 4,
  master: { companyName: '', street: '', postalCode: '', city: '', countryIso: 'DE' },
  owners: [],
  representatives: [],
  extraDocuments: [],
  noRegisterEntry: true,
};

type DocumentLookup = (args: { where: { id: string } }) => Promise<unknown>;

function imageSource({ where }: { where: { id: string } }) {
  return Promise.resolve({
    id: where.id,
    title: 'Ausweis',
    mimeType: 'image/png',
    versions: [
      {
        id: versionFor(where.id),
        scanStatus: 'CLEAN',
        scanCompletedAt: new Date(),
        storageVersionId: 'storage-version',
        storageBucket: 'test',
        storageKey: where.id,
        sha256: Buffer.alloc(32),
        sizeBytes: 42n,
      },
    ],
  });
}

function submissionTx(findDocument: DocumentLookup = imageSource) {
  const existingDocuments = DOCUMENT_IDS.map((documentId, index) => ({
    id: `6${String(index + 1).repeat(7)}-${String(index + 1).repeat(4)}-4${String(index + 1).repeat(3)}-8${String(index + 1).repeat(3)}-${String(index + 1).repeat(12)}`,
    documentId,
    documentSetId:
      index < 2
        ? '70000000-0000-4000-8000-000000000001'
        : index < 4
          ? '70000000-0000-4000-8000-000000000002'
          : index < 6
            ? '70000000-0000-4000-8000-000000000003'
            : '70000000-0000-4000-8000-000000000004',
    type:
      index === 6
        ? 'GESELLSCHAFTSVERTRAG'
        : index === 2 || index === 3
          ? 'REISEPASS'
          : 'PERSONALAUSWEIS',
  }));
  const tx = {
    $executeRaw: vi.fn(),
    client: {
      findFirst: vi.fn().mockResolvedValue({
        kind: 'PERSGES',
        name: 'Muster GbR',
        street: 'Musterweg 1',
        postalCode: '10115',
        city: 'Berlin',
        countryIso: 'DE',
        vatId: null,
      }),
      update: vi.fn(),
    },
    gwgCheck: { update: vi.fn().mockResolvedValue({}) },
    clientConsent: { create: vi.fn().mockResolvedValue({ id: 'consent-1' }) },
    gwgBeneficialOwner: {
      findMany: vi.fn().mockResolvedValue([
        { id: OWNER_ONE, fullName: 'Erika Eins', notes: 'Kanzleivermerk Owner 1' },
        { id: OWNER_TWO, fullName: 'Peter Zwei', notes: 'Kanzleivermerk Owner 2' },
      ]),
      deleteMany: vi.fn().mockResolvedValue({ count: 2 }),
      createMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
    gwgRepresentative: {
      findMany: vi.fn().mockResolvedValue([
        { id: REP_ONE, fullName: 'Erika Eins' },
        { id: REP_TWO, fullName: 'Rita Vertretung' },
      ]),
      deleteMany: vi.fn().mockResolvedValue({ count: 2 }),
      createMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
    gwgIdDocument: {
      findMany: vi.fn().mockResolvedValue(existingDocuments),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      createMany: vi.fn(),
      create: vi.fn(),
      deleteMany: vi.fn(),
    },
    gwgOnboardingInvite: { update: vi.fn() },
    gwgOnboardingDraft: {
      findUnique: vi.fn().mockResolvedValue({ revision: 2, payload: DRAFT_PAYLOAD }),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    document: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirst: vi.fn().mockImplementation(findDocument),
    },
    clientResponsibility: { findMany: vi.fn().mockResolvedValue([]) },
    staffUser: { findMany: vi.fn().mockResolvedValue([]) },
  };
  return tx;
}

describe('gebundener GwG-DRAFT Submit', () => {
  mitLesedienst();

  beforeEach(() => {
    vi.clearAllMocks();
    m.claimInvite.mockResolvedValue({
      ok: true,
      submittedAt: new Date(),
      supersededInviteCount: 0,
    });
    m.resolveBound.mockResolvedValue({ id: CHECK_ID });
    m.renderNotice.mockResolvedValue({ complete: true, version: 1, body: 'Hinweis' });
    m.resolveConsent.mockImplementation(async (_tx, _tenant, value) => value);
    m.evidenceRecord.mockResolvedValue({});
    m.notifyMany.mockResolvedValue(undefined);
    m.ensureGwgRootFolder.mockResolvedValue('gwg-root');
    m.ensureGwgPersonFolder.mockResolvedValue('gwg-person');
    m.lockEvidence.mockResolvedValue(true);
  });

  // D-08: Referenzierbar sind nur finalisierte Uploads der Einladung
  // (document.gwg_onboarding_invite_id); die JSON-Liste gewährt nichts mehr.
  it('lehnt ein nicht über die Einladung hochgeladenes Dokument vor der Einreichungstransaktion ab', async () => {
    m.withSystemContext.mockImplementation(async (_tenantId, callback) => callback(submissionTx()));
    m.inviteFindFirst.mockResolvedValue({
      id: 'invite-1',
      tenantId: 'tenant-1',
      clientId: 'client-1',
      status: 'STARTED',
      expiresAt: new Date('2099-01-01T00:00:00.000Z'),
      gwgCheckId: CHECK_ID,
      createdByStaff: 'staff-1',
      uploadedDocumentIds: [...DOCUMENT_IDS],
      uploadedDocuments: DOCUMENT_IDS.slice(0, 6).map((id) => ({ id })),
      gwgCheck: { idDocuments: [] },
      client: { id: 'client-1', kind: 'PERSGES', name: 'Muster GbR' },
    });

    expect(await submitOnboardingAction(validSubmission())).toEqual({
      ok: false,
      error: 'Referenziertes Dokument wurde nicht über diesen Onboarding-Link hochgeladen.',
    });
    expect(m.inviteFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          uploadedDocuments: {
            where: { versions: { some: { scanStatus: 'CLEAN' } } },
            select: { id: true },
          },
        }),
      }),
    );
    expect(m.claimInvite).not.toHaveBeenCalled();

    // Hat ein anderes Gerät die Datei ersetzt, ist das der Grund (GWG-SELF-ONBOARDING-001).
    expect(await submitOnboardingAction({ ...validSubmission(), draftRevision: 1 })).toMatchObject({
      ok: false,
      conflict: true,
    });
    expect(m.claimInvite).not.toHaveBeenCalled();
  });

  it('erhält Owner-/Vertreter-IDs und Dokument-FKs bei Kenntnisnahme ohne freiwillige Einwilligungen', async () => {
    const tx = submissionTx();
    m.withSystemContext.mockImplementation(async (_tenantId, callback) => callback(tx));
    m.inviteFindFirst.mockResolvedValue({
      id: 'invite-1',
      tenantId: 'tenant-1',
      clientId: 'client-1',
      status: 'STARTED',
      expiresAt: new Date('2099-01-01T00:00:00.000Z'),
      gwgCheckId: CHECK_ID,
      createdByStaff: 'staff-1',
      uploadedDocuments: [],
      gwgCheck: { idDocuments: DOCUMENT_IDS.map((documentId) => ({ documentId })) },
      client: {
        id: 'client-1',
        kind: 'PERSGES',
        name: 'Muster GbR',
        street: 'Musterweg 1',
        postalCode: '10115',
        city: 'Berlin',
        countryIso: 'DE',
        vatId: null,
      },
    });

    const submission = validSubmission();
    const result = await submitOnboardingAction(submission);

    expect(result).toEqual({ ok: true });
    expect(submission.consent.noticeAcknowledged).toBe(true);
    expect(Object.values(submission.consent.selections.communication)).not.toContain(true);
    expect(Object.values(submission.consent.selections.marketing)).not.toContain(true);
    expect(submission.consent.selections.optionSelections).toEqual([]);
    expect(tx.clientConsent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        consents: submission.consent.selections,
        noticeSnapshot: 'Hinweis',
        source: 'PORTAL',
      }),
    });
    expect(m.lockEvidence).toHaveBeenCalledTimes(6);
    expect(tx.document.findFirst).toHaveBeenCalledTimes(6);
    for (const call of tx.gwgIdDocument.updateMany.mock.calls) {
      if (call[0]?.data?.type === 'PERSONALAUSWEIS' || call[0]?.data?.type === 'REISEPASS') {
        expect(call[0]?.data?.viewports).toHaveLength(1);
        expect(call[0]?.data?.verifiedAt).toBeNull();
      }
    }
    expect(tx.gwgBeneficialOwner.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        // GWG-OCR-ASSIST-001: Herkunft aus der Ausweishilfe, nur Feldnamen, ohne Doppelte.
        expect.objectContaining({
          id: OWNER_ONE,
          identityAssistedFields: ['fullName', 'idNumber'],
        }),
        expect.objectContaining({
          id: OWNER_TWO,
          notes: 'Kanzleivermerk Owner 2',
          identityAssistedFields: [],
        }),
      ]),
    });
    expect(tx.gwgRepresentative.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({
          id: REP_ONE,
          linkedBeneficialOwnerId: OWNER_ONE,
          identityAssistedFields: [],
        }),
        expect.objectContaining({
          id: REP_TWO,
          linkedBeneficialOwnerId: null,
          identityAssistedFields: ['idIssuedBy'],
        }),
      ]),
    });
    expect(tx.gwgIdDocument.createMany).not.toHaveBeenCalled();
    expect(tx.gwgIdDocument.create).not.toHaveBeenCalled();
    expect(tx.gwgIdDocument.deleteMany).not.toHaveBeenCalled();
    // GWG-SELF-ONBOARDING-001: Der Zwischenstand endet mit der Einreichung.
    expect(tx.gwgOnboardingDraft.deleteMany).toHaveBeenCalledWith({
      where: { inviteId: expect.any(String) },
    });
    expect(m.ensureGwgRootFolder).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ tenantId: 'tenant-1', clientId: 'client-1' }),
    );
    expect(m.ensureGwgPersonFolder).toHaveBeenCalledTimes(3);
    expect(tx.document.updateMany).toHaveBeenCalledTimes(DOCUMENT_IDS.length);
    expect(tx.gwgIdDocument.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ representativeSubjectId: REP_ONE }),
      }),
    );
    expect(tx.gwgIdDocument.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ documentId: DOCUMENT_IDS[2] }),
        data: expect.objectContaining({ type: 'REISEPASS' }),
      }),
    );
    for (const [, call] of tx.gwgIdDocument.updateMany.mock.calls.entries()) {
      expect(call[0]?.data).not.toHaveProperty('notes');
    }
  });

  it.each([
    { pages: 2, cropPage: 2, expected: { ok: true } },
    {
      pages: 1,
      cropPage: 2,
      expected: {
        ok: false,
        error:
          'Der GwG-Datenstand wurde zwischenzeitlich geändert. Bitte fordern Sie bei der einladenden Stelle eine neue Einladung an.',
      },
    },
  ])(
    'P-13: zählt eine Alt-PDF ohne Upload-Seitenzahl vor der Einreichungstransaktion ($pages Seite[n])',
    async ({ pages, cropPage, expected }) => {
      const pdf = await PDFDocument.create();
      for (let page = 0; page < pages; page += 1) pdf.addPage();
      const pdfBytes = Buffer.from(await pdf.save());
      const legacyPdf = DOCUMENT_IDS[0];
      const tx = submissionTx(({ where }) =>
        where.id === legacyPdf
          ? Promise.resolve({
              id: legacyPdf,
              title: 'Ausweis.pdf',
              mimeType: 'application/pdf',
              versions: [
                {
                  id: versionFor(legacyPdf),
                  scanStatus: 'CLEAN',
                  scanCompletedAt: new Date(),
                  storageVersionId: 'storage-version',
                  storageBucket: 'test',
                  storageKey: legacyPdf,
                  sha256: createHash('sha256').update(pdfBytes).digest(),
                  sizeBytes: BigInt(pdfBytes.length),
                  pdfPageCount: null,
                },
              ],
            })
          : imageSource({ where }),
      );
      m.withSystemContext.mockImplementation(async (_tenantId, callback) => callback(tx));
      m.fetchVerifiedObjectBytes.mockResolvedValueOnce(pdfBytes);
      m.inviteFindFirst.mockResolvedValue({
        id: 'invite-1',
        tenantId: 'tenant-1',
        clientId: 'client-1',
        status: 'STARTED',
        expiresAt: new Date('2099-01-01T00:00:00.000Z'),
        gwgCheckId: CHECK_ID,
        createdByStaff: 'staff-1',
        uploadedDocuments: [],
        gwgCheck: { idDocuments: DOCUMENT_IDS.map((documentId) => ({ documentId })) },
        client: { id: 'client-1', kind: 'PERSGES', name: 'Muster GbR' },
      });
      const submission = validSubmission();
      submission.owners[0]!.idFrontViewport = {
        ...fullIdentityViewport(versionFor(legacyPdf), 'front'),
        page: cropPage,
        height: 0.5,
      };

      expect(await submitOnboardingAction(submission)).toEqual(expected);
      // Download und Zählung laufen vor der Transaktion, die die Einladung beansprucht.
      expect(m.fetchVerifiedObjectBytes).toHaveBeenCalledOnce();
      expect(m.fetchVerifiedObjectBytes.mock.invocationCallOrder[0]).toBeLessThan(
        m.claimInvite.mock.invocationCallOrder[0]!,
      );
    },
  );

  it.each([undefined, false])(
    'weist fehlende Kenntnisnahme (%s) trotz aller freiwilligen Einwilligungen vor Nebenwirkungen ab',
    async (noticeAcknowledged) => {
      const submission = validSubmission();
      const consent: Omit<typeof submission.consent, 'noticeAcknowledged'> & {
        noticeAcknowledged?: boolean;
      } = {
        ...submission.consent,
        selections: {
          ...submission.consent.selections,
          communication: {
            portal: true,
            emailTls: true,
            emailE2e: true,
            phone: true,
            video: true,
            sms: true,
            fax: true,
            details: '',
          },
          marketing: {
            emailNewsletter: true,
            postal: true,
            phone: true,
            sms: true,
            details: '',
          },
        },
      };
      if (noticeAcknowledged === undefined) delete consent.noticeAcknowledged;
      else consent.noticeAcknowledged = noticeAcknowledged;

      const result = await submitOnboardingAction({
        ...submission,
        consent,
      } as Parameters<typeof submitOnboardingAction>[0]);

      expect(result).toEqual({
        ok: false,
        error: 'Datenschutzhinweise: Bitte bestätigen.',
      });
      expect(checkRateLimit).not.toHaveBeenCalled();
      expect(m.inviteFindFirst).not.toHaveBeenCalled();
      expect(m.withSystemContext).not.toHaveBeenCalled();
      expect(m.claimInvite).not.toHaveBeenCalled();
      expect(m.evidenceRecord).not.toHaveBeenCalled();
      expect(m.notifyMany).not.toHaveBeenCalled();
    },
  );

  // Fachkatalog: GWG-SELF-ONBOARDING-001
  it('nennt bei zu langen Angaben Person, Feld und Höchstlänge', async () => {
    const submission = validSubmission();
    submission.owners[1]!.sharePercent = 'x'.repeat(51);
    submission.master.companyName = 'x'.repeat(256);
    expect(await submitOnboardingAction(submission)).toEqual({
      ok: false,
      error: 'Firma / Name: Höchstens 255 Zeichen. Person 2, Anteil: Höchstens 50 Zeichen.',
    });
    expect(m.inviteFindFirst).not.toHaveBeenCalled();
  });

  // Vollprüfung 2026-12-21 (N19, N37): dieselben Stammdatenregeln wie in der Kanzlei.
  it('nimmt weder einen leeren Namen noch eine deutsche PLZ mit falscher Stellenzahl an', async () => {
    const submission = validSubmission();
    submission.master = { ...submission.master, companyName: '  ', postalCode: '123' };
    const result = await submitOnboardingAction(submission);
    expect(result).toMatchObject({
      ok: false,
      error: expect.stringMatching(/^Firma \/ Name: .* PLZ: .*5 Ziffern\.$/),
    });
    expect(m.inviteFindFirst).not.toHaveBeenCalled();
  });
});

describe('F-05 storage errors during the bound submit', () => {
  it('reports an unreadable ID source as a temporary storage problem, not as a changed draft', async () => {
    vi.clearAllMocks();
    m.inviteFindFirst.mockResolvedValue({
      id: 'invite-1',
      tenantId: 'tenant-1',
      clientId: 'client-1',
      status: 'STARTED',
      expiresAt: new Date('2099-01-01T00:00:00.000Z'),
      gwgCheckId: CHECK_ID,
      createdByStaff: 'staff-1',
      uploadedDocuments: [],
      gwgCheck: { idDocuments: DOCUMENT_IDS.map((documentId) => ({ documentId })) },
      client: { id: 'client-1', kind: 'PERSGES', name: 'Muster GbR' },
    });
    m.withSystemContext.mockRejectedValue(
      new IdentitySourceStorageError(new Error('connect ECONNREFUSED seaweedfs:8333')),
    );

    const result = await submitOnboardingAction(validSubmission());

    expect(result).toEqual({
      ok: false,
      error:
        'Die Ausweisdatei kann gerade nicht geladen werden. Bitte versuchen Sie es in einigen Minuten erneut.',
    });
    expect(m.logError).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'submit', cause: 'connect ECONNREFUSED seaweedfs:8333' }),
      'gwg-onboarding: Ausweisdatei im Dokumentenspeicher nicht lesbar',
    );
  });
});
