import { createHash } from 'node:crypto';
import { mitLesedienst } from '@taxtronik/lesedienst/testing';
import { PDFDocument } from 'pdf-lib';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  revokeAllSessions: vi.fn(),
  staffActionGuard: vi.fn(),
  withStaff: vi.fn(),
  withTenantContext: vi.fn(),
  isStaffAdmin: vi.fn(),
  evidenceRecord: vi.fn(),
  revalidatePath: vi.fn(),
  enqueueClientContactsMailTx: vi.fn(),
  kickMailOutboxDelivery: vi.fn(),
  notifyMany: vi.fn(),
  emitN8nEvent: vi.fn(),
  cancelOpenGwgInvites: vi.fn(),
  findCleanGwgDocuments: vi.fn(),
  lockCleanGwgDocuments: vi.fn(),
  organizeGwgDocuments: vi.fn(),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('next/cache', () => ({ revalidatePath: m.revalidatePath }));
vi.mock('@taxtronik/db', () => ({ withTenantContext: m.withTenantContext }));
vi.mock('@taxtronik/config', () => ({ portalBaseUrl: 'https://portal.example.test' }));
// R-05: Ausweisquellen lesen über den gemeinsamen, prüfenden Leseweg.
vi.mock('@taxtronik/storage', () => ({
  fetchVerifiedObjectBytes: vi.fn(),
  StoredObjectError: class StoredObjectError extends Error {},
}));
vi.mock('@/server/container', () => ({ evidenceService: { record: m.evidenceRecord } }));
vi.mock('@/server/auth/rbac', async () => ({
  // F-03: echtes Fehler-Mapping statt Nachbau (toActionError, Fehlerklassen).
  ...(await import('@/server/actions/to-action-error')),
  isStaffAdmin: m.isStaffAdmin,
  assertClientAccessTx: vi.fn(),
}));
vi.mock('@/server/auth/revocation', () => ({ revokeAllSessions: m.revokeAllSessions }));
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: m.emitN8nEvent }));
vi.mock('@/server/gwg/open-invites', () => ({
  cancelOpenGwgInvitesTx: m.cancelOpenGwgInvites,
}));
vi.mock('@/server/mail/outbox', () => ({
  enqueueClientContactsMailTx: m.enqueueClientContactsMailTx,
  kickMailOutboxDelivery: m.kickMailOutboxDelivery,
}));
vi.mock('@/server/notifications/service', () => ({ notifyMany: m.notifyMany }));
vi.mock('@/server/logger', () => ({ log: m.log }));
vi.mock('@/server/gwg/evidence-documents', () => ({
  findCleanGwgEvidenceDocumentsTx: m.findCleanGwgDocuments,
  lockCleanGwgEvidenceDocumentsTx: m.lockCleanGwgDocuments,
}));
vi.mock('@/server/gwg/document-folders', () => ({
  organizeGwgDocumentsTx: m.organizeGwgDocuments,
}));
vi.mock('@/server/actions/staff-action', async () => {
  const { parseFormData } = await import('@/server/actions/form-data');
  return {
    ActionError: (await import('@/server/actions/action-error')).ActionError,
    staffActionGuard: m.staffActionGuard,
    withStaff: m.withStaff,
    // K-02: echter mehrphasiger Ablauf über dem Gate-Mock.
    staffAction: (
      await vi.importActual<typeof import('@/server/actions/action-runner')>(
        '@/server/actions/action-runner',
      )
    ).createActionRunner(m.staffActionGuard),
    parseFormData,
  };
});

import {
  addBeneficialOwnerRoleAction,
  addGwgPersonAction,
  removeBeneficialOwnerAction,
  updateBeneficialOwnerAction,
  updateGwgPersonGeneralAction,
} from '../owner-actions';
import {
  addIdDocumentAction,
  extendIdentityDocumentSetAction,
  removeGwgEvidenceLinkAction,
  selectCurrentIdentityDocumentSetAction,
  searchUnlinkedGwgDocumentsAction,
  updateIdDocumentsAction,
} from '../id-document-actions';
import {
  saveLegalEntityDetailsAction,
  saveRiskAnswersAction,
  rejectCheckAction,
  startNewCheckCycleAction,
  submitCheckForReviewAction,
  verifyCheckAction,
} from '../actions';
import {
  gwgBeneficialOwnerRevision,
  gwgIdentityDocumentSetRevision,
  gwgLegalEntityRevision,
  gwgPersonGeneralRevision,
  gwgRiskRevision,
} from '@/server/gwg/revisions';
import { identityPersonState } from '@/server/gwg/identity-subject';
import { CONFIRMED_IDENTITY_DOCUMENT } from '@/server/gwg/invalidated-identity-sets';
import { gwgProfessionalReviewSnapshotHash } from '@/server/gwg/review-snapshot';
import { fetchVerifiedObjectBytes } from '@taxtronik/storage';

const CHECK_ID = '11111111-1111-4111-8111-111111111111';
const CLIENT_ID = '22222222-2222-4222-8222-222222222222';
const NEWER_CHECK_ID = '44444444-4444-4444-8444-444444444444';
const DATABASE_NOW = new Date('2026-07-15T15:30:00.000Z');

function validDocument(type: string, ownerName = 'Erika Muster') {
  const personal = type === 'PERSONALAUSWEIS' || type === 'REISEPASS';
  return {
    id: `id-${type}`,
    gwgCheckId: CHECK_ID,
    documentSetId: `set-${type}`,
    type,
    ownerName,
    number: type === 'PERSONALAUSWEIS' ? 'L01X00T47' : null,
    issuedBy: type === 'PERSONALAUSWEIS' ? 'Stadt Berlin' : null,
    issueDate: new Date('2025-01-01T00:00:00Z'),
    expiryDate: type === 'PERSONALAUSWEIS' ? new Date('2099-01-01T00:00:00Z') : null,
    verifiedAt: personal ? new Date('2026-07-15T00:00:00Z') : null,
    naturalClientSubjectId: null,
    beneficialOwnerSubjectId: null,
    representativeSubjectId: personal ? '33333333-3333-4333-8333-333333333333' : null,
    identityAssignmentConfirmedAt: personal ? new Date('2026-07-15T00:00:00Z') : null,
    identityAssignmentConfirmedBy: personal ? 'staff-1' : null,
    documentId: `doc-${type}`,
    notes: type === 'PERSONALAUSWEIS' ? 'Original eingesehen' : null,
    document: {
      id: `doc-${type}`,
      tenantId: 'tenant-1',
      clientId: CLIENT_ID,
      classification: 'GWG_EVIDENCE',
      deletedAt: null,
      gwgDestructionRequestedAt: null,
      gwgDestroyedAt: null,
      versions: [{ scanStatus: 'CLEAN', scanCompletedAt: DATABASE_NOW }],
    },
  };
}

function completeCheck(overrides: Record<string, unknown> = {}) {
  return {
    id: CHECK_ID,
    clientId: CLIENT_ID,
    status: 'IN_REVIEW',
    reviewSubmittedAt: new Date('2026-07-15T09:00:00.000Z'),
    reviewSubmittedBy: 'staff-1',
    createdAt: new Date('2026-07-14T12:00:00.000Z'),
    destroyedAt: null,
    notes: 'Identifizierung vollständig.',
    riskScore: 2,
    riskLevel: 'LOW',
    riskAnswers: {
      jurisdiction: 0,
      industry: 0,
      pep: 0,
      cash_intensity: 0,
      transparency: 0,
      transaction_complexity: 0,
    },
    client: { id: CLIENT_ID, name: 'Muster GmbH', kind: 'JURPERS' },
    beneficialOwners: [
      {
        id: '44444444-4444-4444-8444-444444444444',
        fullName: 'Erika Muster',
        birthDate: new Date('1980-01-02T00:00:00Z'),
        birthPlace: 'Berlin',
        residence: 'Musterstraße 1, 10115 Berlin',
        nationality: 'deutsch',
        ownershipPct: 100,
        isPep: false,
        notes: 'Alleinige Gesellschafterin',
      },
    ],
    legalForm: 'GmbH',
    registerNumber: 'HRB 12345',
    registerAuthority: 'AG Charlottenburg',
    noRegisterEntry: false,
    representativeNames: ['Erika Muster'],
    representatives: [
      {
        id: '33333333-3333-4333-8333-333333333333',
        gwgCheckId: CHECK_ID,
        fullName: 'Erika Muster',
        birthDate: new Date('1980-01-02T00:00:00Z'),
        birthPlace: 'Berlin',
        residence: 'Musterstraße 1, 10115 Berlin',
        nationality: 'deutsch',
        isPep: false,
        position: 0,
        linkedBeneficialOwnerId: '44444444-4444-4444-8444-444444444444',
      },
    ],
    ownershipStructureNotes: 'Erika Muster hält sämtliche Anteile.',
    idDocuments: [
      validDocument('PERSONALAUSWEIS'),
      validDocument('HANDELSREGISTERAUSZUG'),
      validDocument('TRANSPARENZREGISTER_AUSZUG'),
    ],
    ...overrides,
  };
}

function formData(shownClientKind = 'JURPERS') {
  const data = new FormData();
  data.set('shownClientKind', shownClientKind);
  data.set('checkId', CHECK_ID);
  data.set('clientId', CLIENT_ID);
  return data;
}

type IdentityRow = Parameters<typeof gwgIdentityDocumentSetRevision>[0][number];

/** Feld der Seite: Stand jedes aktiven Ausweissatzes, den sie zeigt. */
function shownIdentitySets(rows: object[]): string {
  const documents = rows as IdentityRow[];
  return JSON.stringify(
    Object.fromEntries(
      documents.map(({ documentSetId }) => [
        documentSetId,
        gwgIdentityDocumentSetRevision(
          documents.filter((document) => document.documentSetId === documentSetId),
        ),
      ]),
    ),
  );
}

function verificationFormData(check = completeCheck()) {
  const data = formData();
  data.set('professionalAttestation', 'confirmed');
  data.set('reviewSnapshotVersion', '3');
  data.set('reviewSnapshotHash', gwgProfessionalReviewSnapshotHash(check));
  return data;
}

function makeTx(check: ReturnType<typeof completeCheck>) {
  return {
    tenantSetting: {
      findUnique: vi.fn().mockResolvedValue({ value: { sanctionsScreening: false } }),
    },
    sanctionsSourceState: { findUnique: vi.fn().mockResolvedValue(null) },
    $executeRaw: vi.fn().mockResolvedValue(0),
    $queryRaw: vi.fn().mockResolvedValue([{ statementTimestamp: DATABASE_NOW }]),
    clientResponsibility: {
      findFirst: vi.fn().mockResolvedValue({ id: 'resp-1' }),
      findMany: vi.fn().mockResolvedValue([{ staffId: 'staff-1' }]),
    },
    gwgCheck: {
      findFirst: vi.fn().mockResolvedValue(check),
      count: vi.fn().mockResolvedValue(0),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    client: {
      findUnique: vi.fn().mockResolvedValue({ kind: 'JURPERS' }),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    clientContact: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    gwgOnboardingInvite: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    notification: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
}

function makeStartCycleTx(
  latest: ReturnType<typeof completeCheck> | null,
  counts: { invalidated?: number; deactivated?: number } = {},
) {
  return {
    $executeRaw: vi.fn().mockResolvedValue(0),
    $queryRaw: vi.fn().mockResolvedValue([{ statementTimestamp: DATABASE_NOW }]),
    gwgCheck: {
      findFirst: vi.fn().mockResolvedValue(latest),
      create: vi.fn().mockResolvedValue({ id: NEWER_CHECK_ID }),
      updateMany: vi.fn().mockResolvedValue({ count: counts.invalidated ?? 0 }),
      update: vi.fn().mockResolvedValue({}),
    },
    gwgBeneficialOwner: {
      createMany: vi.fn().mockResolvedValue({ count: latest?.beneficialOwners.length ?? 0 }),
    },
    gwgRepresentative: {
      createMany: vi.fn().mockResolvedValue({ count: latest?.representatives.length ?? 0 }),
    },
    gwgIdDocument: {
      createMany: vi.fn().mockResolvedValue({ count: latest?.idDocuments.length ?? 0 }),
    },
    client: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ kind: 'JURPERS' }),
      updateMany: vi.fn().mockResolvedValue({ count: counts.deactivated ?? 0 }),
    },
  };
}

function runWithStaffOn(tx: unknown) {
  const mutableTx = tx as {
    $executeRaw?: ReturnType<typeof vi.fn>;
    $queryRaw?: ReturnType<typeof vi.fn>;
    gwgOnboardingInvite?: { findMany: ReturnType<typeof vi.fn> };
    notification?: { updateMany: ReturnType<typeof vi.fn> };
  };
  // ACCESS-NOTIFICATION-RECIPIENT-001: resolveNotificationsTx fragt den Akteur ab
  // und schließt die Hinweise aller Beteiligten dann über eine DB-Funktion.
  mutableTx.$queryRaw ??= vi.fn().mockResolvedValue([{ actorType: 'STAFF', resolvedCount: 0 }]);
  mutableTx.$executeRaw ??= vi.fn().mockResolvedValue(0);
  mutableTx.gwgOnboardingInvite ??= {
    findMany: vi.fn().mockResolvedValue([]),
  };
  mutableTx.notification ??= {
    updateMany: vi.fn().mockResolvedValue({ count: 0 }),
  };
  m.withStaff.mockImplementation(async (fn: (tx: unknown, ctx: unknown) => Promise<unknown>) => {
    try {
      const payload = await fn(tx, {
        tenantId: 'tenant-1',
        staffId: 'staff-1',
        session: {},
      });
      return { ok: true, ...((payload as Record<string, unknown> | undefined) ?? {}) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Fehler' };
    }
  });
  // staffAction-Actions (K-02) öffnen ihre Transaktionen selbst.
  m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
    fn(tx),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  m.staffActionGuard.mockResolvedValue({
    ok: true,
    tenantId: 'tenant-1',
    staffId: 'staff-1',
    ctx: { tenantId: 'tenant-1', actorId: 'staff-1', actorType: 'STAFF' },
    session: {},
  });
  m.isStaffAdmin.mockReturnValue(true);
  m.evidenceRecord.mockResolvedValue({});
  m.enqueueClientContactsMailTx.mockResolvedValue('outbox-1');
  m.notifyMany.mockResolvedValue(undefined);
  m.findCleanGwgDocuments.mockResolvedValue([]);
  m.lockCleanGwgDocuments.mockResolvedValue(true);
  m.organizeGwgDocuments.mockResolvedValue(undefined);
});

describe('atomare GwG-Bearbeitung', () => {
  mitLesedienst();

  it('verwirft eine verspätete Risikospeicherung nach parallelem Statuswechsel', async () => {
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          client: { kind: 'JURPERS' },
          status: 'IN_REVIEW',
          riskScore: 2,
          riskLevel: 'LOW',
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        update: vi.fn(),
      },
    };
    runWithStaffOn(tx);

    const result = await saveRiskAnswersAction({
      checkId: CHECK_ID,
      clientId: CLIENT_ID,
      shownClientKind: 'JURPERS',
      answers: {
        jurisdiction: 0,
        industry: 0,
        pep: 0,
        cash_intensity: 0,
        transparency: 0,
        transaction_complexity: 0,
      },
      expectedRevision: gwgRiskRevision({
        riskAnswers: {},
        riskScore: 2,
        riskLevel: 'LOW',
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('parallel geändert');
    expect(tx.gwgCheck.update).not.toHaveBeenCalled();
  });

  it('verwirft auch ein verspätetes Speichern unveränderter Rechtsträgerdaten', async () => {
    const tx = {
      gwgCheck: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({
            status: 'IN_REVIEW',
            legalForm: 'GbR',
            registerNumber: null,
            registerAuthority: null,
            noRegisterEntry: true,
            representativeNames: ['Erika Muster'],
            representatives: [
              {
                id: '33333333-3333-4333-8333-333333333333',
                fullName: 'Erika Muster',
                position: 0,
              },
            ],
            beneficialOwners: [],
            ownershipStructureNotes: 'Erika Muster kontrolliert die Gesellschaft.',
            client: { kind: 'PERSGES' },
          })
          .mockResolvedValueOnce(null),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        update: vi.fn(),
      },
    };
    runWithStaffOn(tx);
    const data = formData('PERSGES');
    data.set('legalForm', 'GbR');
    data.set('noRegisterEntry', 'on');
    data.set(
      'representativesJson',
      JSON.stringify([
        {
          id: '33333333-3333-4333-8333-333333333333',
          fullName: 'Erika Muster',
          isNew: false,
        },
      ]),
    );
    data.set('ownershipStructureNotes', 'Erika Muster kontrolliert die Gesellschaft.');
    data.set(
      'expectedRevision',
      gwgLegalEntityRevision({
        legalForm: 'GbR',
        registerNumber: null,
        registerAuthority: null,
        noRegisterEntry: true,
        representativeNames: ['Erika Muster'],
        representatives: [
          {
            id: '33333333-3333-4333-8333-333333333333',
            fullName: 'Erika Muster',
            position: 0,
          },
        ],
        ownershipStructureNotes: 'Erika Muster kontrolliert die Gesellschaft.',
      }),
    );

    const result = await saveLegalEntityDetailsAction(null, data);

    expect(result.ok).toBe(false);
    expect(result.error).toContain('parallel geändert');
    expect(tx.gwgCheck.update).not.toHaveBeenCalled();
  });

  // Fachkatalog: GWG-BENEFICIAL-OWNERS-001
  it('verlangt beim manuellen Erfassen eine ausdrückliche PEP-Angabe', async () => {
    const data = formData();
    data.set('fullName', 'Erika Muster');
    data.set('isBeneficialOwner', 'on');
    data.set('birthDate', '1980-01-02');
    data.set('birthPlace', 'Berlin');
    data.set('residence', 'Musterstraße 1, 10115 Berlin');
    data.set('nationality', 'deutsch');

    const result = await addGwgPersonAction(null, data);

    expect(result).toMatchObject({ ok: false, errorCode: 'VALIDATION_ERROR' });
    expect(Object.keys(result.fieldErrors ?? {})).toEqual(['isPep']);
    expect(m.withStaff).not.toHaveBeenCalled();
  });

  it('GWG-REPRESENTATIVE-AUTHORITY-001: weist die alte Freitextpflege für Vertreter zurück', async () => {
    const data = formData();
    data.set('legalForm', 'GbR');
    data.set('noRegisterEntry', 'on');
    data.set('representativeNamesText', 'Erika Muster');
    data.set('ownershipStructureNotes', 'Erika Muster kontrolliert die Gesellschaft.');
    data.set('expectedRevision', 'stale');

    const result = await saveLegalEntityDetailsAction(null, data);

    // R-12: dieselbe Meldung, zusätzlich am Feld der Vertreterliste.
    expect(result).toEqual({
      ok: false,
      error: 'Gesetzliche Vertreter müssen über erfasste Personen ausgewählt werden.',
      errorCode: 'VALIDATION_ERROR',
      fieldErrors: {
        representativesJson: [
          'Gesetzliche Vertreter müssen über erfasste Personen ausgewählt werden.',
        ],
      },
    });
    expect(m.withStaff).not.toHaveBeenCalled();
  });

  it('blockiert ein zukünftiges Geburtsdatum bereits vor dem Datenbankzugriff', async () => {
    const data = formData();
    data.set('fullName', 'Erika Muster');
    data.set('isBeneficialOwner', 'on');
    data.set('birthDate', '9999-01-01');
    data.set('birthPlace', 'Berlin');
    data.set('residence', 'Musterstraße 1, 10115 Berlin');
    data.set('nationality', 'deutsch');
    data.set('isPep', 'false');

    const result = await addGwgPersonAction(null, data);

    expect(result).toMatchObject({ ok: false, errorCode: 'VALIDATION_ERROR' });
    expect(Object.keys(result.fieldErrors ?? {})).toEqual(['birthDate']);
    expect(m.withStaff).not.toHaveBeenCalled();
  });

  // Fachkatalog: GWG-BENEFICIAL-OWNERS-001
  it('übernimmt den ausdrücklich gewählten PEP-Status beim manuellen Erfassen', async () => {
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'DRAFT',
          client: { kind: 'JURPERS' },
          representatives: [],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      gwgBeneficialOwner: {
        create: vi.fn().mockResolvedValue({ id: '33333333-3333-4333-8333-333333333333' }),
      },
      gwgRepresentative: { create: vi.fn() },
    };
    runWithStaffOn(tx);
    const data = formData();
    data.set('fullName', 'Erika Muster');
    data.set('isBeneficialOwner', 'on');
    data.set('birthDate', '1980-01-02');
    data.set('birthPlace', 'Berlin');
    data.set('residence', 'Musterstraße 1, 10115 Berlin');
    data.set('nationality', 'deutsch');
    data.set('isPep', 'true');

    const result = await addGwgPersonAction(null, data);

    expect(result).toEqual({ ok: true });
    expect(tx.gwgBeneficialOwner.create).toHaveBeenCalledWith({
      data: {
        gwgCheckId: CHECK_ID,
        fullName: 'Erika Muster',
        birthDate: new Date('1980-01-02T00:00:00.000Z'),
        birthPlace: 'Berlin',
        residence: 'Musterstraße 1, 10115 Berlin',
        nationality: 'deutsch',
        ownershipPct: null,
        isPep: true,
      },
      select: { id: true },
    });
    expect(tx.gwgRepresentative.create).not.toHaveBeenCalled();
  });

  // Fachkatalog: GWG-BENEFICIAL-OWNERS-001, GWG-REPRESENTATIVE-AUTHORITY-001
  it('erfasst eine neue Person mit ausgewählten Rollen statt einer freien Vertreterzeile', async () => {
    const ownerId = '33333333-3333-4333-8333-333333333333';
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'DRAFT',
          client: { kind: 'JURPERS' },
          representatives: [{ position: 0 }],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn().mockResolvedValue({}),
      },
      gwgBeneficialOwner: {
        create: vi.fn().mockResolvedValue({ id: ownerId }),
      },
      gwgRepresentative: {
        create: vi.fn().mockResolvedValue({ id: '44444444-4444-4444-8444-444444444444' }),
        findMany: vi.fn().mockResolvedValue([
          { id: '44444444-4444-4444-8444-444444444444', fullName: 'Erika Muster', position: 1 },
          { id: '55555555-5555-4555-8555-555555555555', fullName: 'Max Vertreter', position: 0 },
        ]),
      },
    };
    runWithStaffOn(tx);
    const data = formData();
    data.set('fullName', 'Erika Muster');
    data.set('isBeneficialOwner', 'on');
    data.set('isRepresentative', 'on');
    data.set('birthDate', '1980-01-02');
    data.set('birthPlace', 'Berlin');
    data.set('residence', 'Musterstraße 1, 10115 Berlin');
    data.set('nationality', 'deutsch');
    data.set('isPep', 'false');

    expect(await addGwgPersonAction(null, data)).toEqual({ ok: true });
    expect(tx.gwgBeneficialOwner.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        gwgCheckId: CHECK_ID,
        fullName: 'Erika Muster',
        isPep: false,
      }),
      select: { id: true },
    });
    expect(tx.gwgRepresentative.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        gwgCheckId: CHECK_ID,
        fullName: 'Erika Muster',
        position: 1,
        linkedBeneficialOwnerId: ownerId,
      }),
    });
    expect(tx.gwgCheck.update).toHaveBeenCalledWith({
      where: { id: CHECK_ID },
      data: { representativeNames: ['Max Vertreter', 'Erika Muster'] },
    });
    expect(m.evidenceRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'gwg.person.add',
        after: expect.objectContaining({
          roles: ['WIRTSCHAFTLICH_BERECHTIGT', 'VERTRETUNGSBERECHTIGT'],
        }),
      }),
    );
  });

  // Fachkatalog: GWG-REPRESENTATIVE-AUTHORITY-001
  it('erfasst eine reine Vertreterperson ohne wirtschaftliche Eigentümerrolle', async () => {
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'DRAFT',
          client: { kind: 'PERSGES' },
          representatives: [],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn().mockResolvedValue({}),
      },
      gwgBeneficialOwner: { create: vi.fn() },
      gwgRepresentative: {
        create: vi.fn().mockResolvedValue({ id: 'representative-1' }),
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: 'representative-1', fullName: 'Max Vertreter', position: 0 }]),
      },
    };
    runWithStaffOn(tx);
    const data = formData('PERSGES');
    data.set('fullName', 'Max Vertreter');
    data.set('birthDate', '1980-01-02');
    data.set('birthPlace', 'Berlin');
    data.set('residence', 'Musterstraße 1, 10115 Berlin');
    data.set('nationality', 'deutsch');
    data.set('isPep', 'false');
    data.set('isRepresentative', 'on');

    expect(await addGwgPersonAction(null, data)).toEqual({ ok: true });
    expect(tx.gwgBeneficialOwner.create).not.toHaveBeenCalled();
    expect(tx.gwgRepresentative.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        gwgCheckId: CHECK_ID,
        fullName: 'Max Vertreter',
        birthDate: new Date('1980-01-02T00:00:00.000Z'),
        birthPlace: 'Berlin',
        residence: 'Musterstraße 1, 10115 Berlin',
        nationality: 'deutsch',
        isPep: false,
        position: 0,
        linkedBeneficialOwnerId: null,
      }),
    });
    expect(tx.gwgCheck.update).toHaveBeenCalledWith({
      where: { id: CHECK_ID },
      data: { representativeNames: ['Max Vertreter'] },
    });
  });

  // Fachkatalog: GWG-BENEFICIAL-OWNERS-001, GWG-REPRESENTATIVE-AUTHORITY-001
  it('ergänzt eine bestehende gesetzliche Vertretung atomar um die wirtschaftlich-berechtigte Rolle', async () => {
    const representativeId = '33333333-3333-4333-8333-333333333333';
    const ownerId = '44444444-4444-4444-8444-444444444444';
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'IN_REVIEW',
          client: { kind: 'JURPERS' },
          representatives: [
            {
              id: representativeId,
              fullName: 'Max Vertreter',
              birthDate: new Date('1980-01-02T00:00:00.000Z'),
              birthPlace: 'Berlin',
              residence: 'Musterstraße 1, 10115 Berlin',
              nationality: 'deutsch',
              isPep: false,
              linkedBeneficialOwnerId: null,
            },
          ],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      gwgBeneficialOwner: {
        create: vi.fn().mockResolvedValue({ id: ownerId }),
      },
      gwgRepresentative: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      gwgIdDocument: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };
    runWithStaffOn(tx);
    const data = formData();
    data.set('representativeId', representativeId);
    data.set('ownershipPct', '40');

    expect(await addBeneficialOwnerRoleAction(null, data)).toEqual({
      ok: true,
      savedAt: expect.any(Number),
      createdOwnerId: ownerId,
      reviewReset: true,
    });
    expect(tx.gwgBeneficialOwner.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        gwgCheckId: CHECK_ID,
        fullName: 'Max Vertreter',
        ownershipPct: 40,
        isPep: false,
      }),
      select: { id: true },
    });
    expect(tx.gwgRepresentative.updateMany).toHaveBeenCalledWith({
      where: {
        id: representativeId,
        gwgCheckId: CHECK_ID,
        linkedBeneficialOwnerId: null,
      },
      data: { linkedBeneficialOwnerId: ownerId },
    });
    expect(m.evidenceRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'gwg.person.roles.update',
        after: expect.objectContaining({
          roles: ['VERTRETUNGSBERECHTIGT', 'WIRTSCHAFTLICH_BERECHTIGT'],
        }),
      }),
    );
  });

  // Fachkatalog: GWG-BENEFICIAL-OWNERS-001, GWG-REPRESENTATIVE-AUTHORITY-001,
  // GWG-IDENTIFICATION-EVIDENCE-001
  it('speichert allgemeine Angaben einer Doppelrolle einmal und synchronisiert beide Rollensnapshots', async () => {
    const ownerId = '33333333-3333-4333-8333-333333333333';
    const representativeId = '44444444-4444-4444-8444-444444444444';
    const current = {
      fullName: 'Erika Muster',
      birthDate: new Date('1980-01-02T00:00:00.000Z'),
      birthPlace: 'Bonn',
      residence: 'Musterstraße 1, 10115 Berlin',
      nationality: 'deutsch',
      isPep: false,
    };
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'IN_REVIEW',
          client: { kind: 'JURPERS' },
          representativeNames: ['Erika Muster'],
          beneficialOwners: [{ id: ownerId, ...current }],
          representatives: [
            {
              id: representativeId,
              ...current,
              position: 0,
              linkedBeneficialOwnerId: ownerId,
            },
          ],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      gwgBeneficialOwner: { update: vi.fn().mockResolvedValue({}) },
      gwgRepresentative: { update: vi.fn().mockResolvedValue({}) },
      gwgIdDocument: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };
    runWithStaffOn(tx);
    const data = formData();
    data.set('ownerId', ownerId);
    data.set('representativeId', representativeId);
    data.set('fullName', 'Erika Muster');
    data.set('birthDate', '1980-01-02');
    data.set('birthPlace', 'Berlin');
    data.set('residence', 'Musterstraße 1, 10115 Berlin');
    data.set('nationality', 'deutsch');
    data.set('isPep', 'true');
    data.set('expectedRevision', gwgPersonGeneralRevision(current));

    const result = await updateGwgPersonGeneralAction(null, data);

    expect(result).toMatchObject({
      ok: true,
      reviewReset: true,
      saved: {
        fullName: 'Erika Muster',
        birthDate: '1980-01-02',
        birthPlace: 'Berlin',
        residence: 'Musterstraße 1, 10115 Berlin',
        nationality: 'deutsch',
        isPep: true,
      },
    });
    const commonData = {
      fullName: 'Erika Muster',
      birthDate: new Date('1980-01-02T00:00:00.000Z'),
      birthPlace: 'Berlin',
      residence: 'Musterstraße 1, 10115 Berlin',
      nationality: 'deutsch',
      isPep: true,
    };
    expect(tx.gwgBeneficialOwner.update).toHaveBeenCalledWith({
      where: { id: ownerId },
      data: commonData,
    });
    expect(tx.gwgRepresentative.update).toHaveBeenCalledWith({
      where: { id: representativeId },
      data: commonData,
    });
    expect(m.evidenceRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ action: 'gwg.person.general.update' }),
    );
  });

  // Fachkatalog: GWG-BENEFICIAL-OWNERS-001, GWG-REPRESENTATIVE-AUTHORITY-001,
  // GWG-IDENTIFICATION-EVIDENCE-001
  it('liefert bei veralteten allgemeinen Angaben den aktuellen Stand für den automatischen UI-Abgleich', async () => {
    const ownerId = '33333333-3333-4333-8333-333333333333';
    const current = {
      fullName: 'Erika Serverstand',
      birthDate: new Date('1980-01-02T00:00:00.000Z'),
      birthPlace: 'Köln',
      residence: 'Serverstraße 2, 50667 Köln',
      nationality: 'deutsch',
      isPep: true,
    };
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'DRAFT',
          client: { kind: 'JURPERS' },
          representativeNames: [],
          beneficialOwners: [{ id: ownerId, ...current }],
          representatives: [],
        }),
        updateMany: vi.fn(),
      },
      gwgBeneficialOwner: { update: vi.fn() },
      gwgRepresentative: { update: vi.fn() },
      gwgIdDocument: { findMany: vi.fn(), updateMany: vi.fn() },
    };
    runWithStaffOn(tx);
    const data = formData();
    data.set('ownerId', ownerId);
    data.set('representativeId', '');
    data.set('fullName', 'Erika Lokaler Entwurf');
    data.set('birthDate', '1980-01-02');
    data.set('birthPlace', 'Bonn');
    data.set('residence', 'Lokale Straße 1, 53111 Bonn');
    data.set('nationality', 'deutsch');
    data.set('isPep', 'false');
    data.set('expectedRevision', 'veraltete-revision');

    const result = await updateGwgPersonGeneralAction(null, data);

    expect(result).toEqual({
      ok: false,
      errorCode: 'CONFLICT',
      conflict: true,
      latest: {
        fullName: 'Erika Serverstand',
        birthDate: '1980-01-02',
        birthPlace: 'Köln',
        residence: 'Serverstraße 2, 50667 Köln',
        nationality: 'deutsch',
        isPep: true,
      },
      revision: gwgPersonGeneralRevision(current),
      error:
        'Die allgemeinen Angaben wurden zwischenzeitlich geändert. Es wurde nichts gespeichert; der aktuelle Stand wird nachgeladen.',
    });
    expect(tx.gwgCheck.updateMany).not.toHaveBeenCalled();
    expect(tx.gwgBeneficialOwner.update).not.toHaveBeenCalled();
    expect(m.evidenceRecord).not.toHaveBeenCalled();
  });

  // GWG-BENEFICIAL-OWNERS-001, GWG-REPRESENTATIVE-AUTHORITY-001,
  // GWG-IDENTIFICATION-EVIDENCE-001: unveränderte Abbildungen nach Helper-Extraktion.
  it('korrigiert alle Personenangaben atomar, auditierbar und nimmt die Übergabe zurück', async () => {
    const ownerDocument = {
      ...validDocument('PERSONALAUSWEIS'),
      beneficialOwnerSubjectId: '33333333-3333-4333-8333-333333333333',
      representativeSubjectId: null,
      verifiedAt: null,
      identityAssignmentConfirmedAt: null,
      identityAssignmentConfirmedBy: null,
    };
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'IN_REVIEW',
          client: { kind: 'JURPERS' },
          representatives: [
            {
              id: '44444444-4444-4444-8444-444444444444',
              fullName: 'Erika Alt',
              position: 0,
              linkedBeneficialOwnerId: '33333333-3333-4333-8333-333333333333',
            },
          ],
          beneficialOwners: [
            {
              id: '33333333-3333-4333-8333-333333333333',
              fullName: 'Erika Alt',
              birthDate: new Date('1980-01-02T00:00:00.000Z'),
              birthPlace: 'Bonn',
              residence: 'Bonn',
              nationality: 'deutsch',
              ownershipPct: '40.00',
              isPep: false,
            },
          ],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn().mockResolvedValue({}),
      },
      gwgBeneficialOwner: {
        update: vi.fn().mockResolvedValue({}),
      },
      gwgRepresentative: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: 'representative-1', fullName: 'Erika Muster', position: 0 }]),
      },
      gwgIdDocument: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([
            { ...ownerDocument, verifiedAt: new Date('2026-10-01T08:00:00.000Z') },
          ])
          .mockResolvedValueOnce([ownerDocument]),
        updateMany: vi.fn().mockResolvedValue({ count: 2 }),
      },
    };
    runWithStaffOn(tx);
    const data = formData();
    data.set('ownerId', '33333333-3333-4333-8333-333333333333');
    data.set('fullName', 'Erika Muster');
    data.set('birthDate', '1981-03-04');
    data.set('birthPlace', 'Berlin');
    data.set('residence', 'Hamburg');
    data.set('nationality', 'deutsch');
    data.set('ownershipPct', '51.25');
    data.set('isPep', 'true');
    data.set(
      'expectedRevision',
      gwgBeneficialOwnerRevision({
        id: '33333333-3333-4333-8333-333333333333',
        fullName: 'Erika Alt',
        birthDate: new Date('1980-01-02T00:00:00.000Z'),
        birthPlace: 'Bonn',
        residence: 'Bonn',
        nationality: 'deutsch',
        ownershipPct: '40.00',
        isPep: false,
      }),
    );

    const result = await updateBeneficialOwnerAction(null, data);

    expect(result).toEqual({
      ok: true,
      savedAt: expect.any(Number),
      reviewReset: true,
      riskInvalidated: true,
      invalidatedIdentitySets: [
        {
          documentSetId: ownerDocument.documentSetId,
          previousRevision: gwgIdentityDocumentSetRevision([
            { ...ownerDocument, verifiedAt: new Date('2026-10-01T08:00:00.000Z') },
          ]),
          revision: gwgIdentityDocumentSetRevision([ownerDocument]),
        },
      ],
      revision: expect.any(String),
      saved: {
        id: '33333333-3333-4333-8333-333333333333',
        fullName: 'Erika Muster',
        birthDate: '1981-03-04',
        birthPlace: 'Berlin',
        residence: 'Hamburg',
        nationality: 'deutsch',
        ownershipPct: '51.25',
        isPep: true,
      },
    });
    expect(tx.gwgCheck.updateMany).toHaveBeenCalledWith({
      where: { id: CHECK_ID, clientId: CLIENT_ID, status: 'IN_REVIEW', destroyedAt: null },
      data: {
        status: 'DRAFT',
        reviewSubmittedAt: null,
        reviewSubmittedBy: null,
        riskLevel: null,
        riskScore: null,
        riskAnswers: expect.any(Object),
        riskBreakdown: expect.any(Object),
      },
    });
    expect(tx.gwgBeneficialOwner.update).toHaveBeenCalledWith({
      where: { id: '33333333-3333-4333-8333-333333333333' },
      data: {
        fullName: 'Erika Muster',
        birthDate: new Date('1981-03-04T00:00:00.000Z'),
        birthPlace: 'Berlin',
        residence: 'Hamburg',
        nationality: 'deutsch',
        ownershipPct: 51.25,
        isPep: true,
      },
    });
    expect(tx.gwgRepresentative.updateMany).toHaveBeenCalledWith({
      where: {
        id: '44444444-4444-4444-8444-444444444444',
        gwgCheckId: CHECK_ID,
        linkedBeneficialOwnerId: '33333333-3333-4333-8333-333333333333',
      },
      data: {
        fullName: 'Erika Muster',
        birthDate: new Date('1981-03-04T00:00:00.000Z'),
        birthPlace: 'Berlin',
        residence: 'Hamburg',
        nationality: 'deutsch',
        isPep: true,
      },
    });
    expect(tx.gwgCheck.update).toHaveBeenCalledWith({
      where: { id: CHECK_ID },
      data: { representativeNames: ['Erika Muster'] },
    });
    expect(tx.gwgIdDocument.updateMany).toHaveBeenCalledWith({
      where: {
        gwgCheckId: CHECK_ID,
        supersededAt: null,
        OR: [
          { beneficialOwnerSubjectId: { in: ['33333333-3333-4333-8333-333333333333'] } },
          { representativeSubjectId: { in: ['44444444-4444-4444-8444-444444444444'] } },
        ],
        AND: CONFIRMED_IDENTITY_DOCUMENT,
      },
      data: {
        identityAssignmentConfirmedAt: null,
        identityAssignmentConfirmedBy: null,
        verifiedAt: null,
      },
    });
    expect(m.evidenceRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'gwg.owner.update',
        resourceId: '33333333-3333-4333-8333-333333333333',
        before: {
          fullName: 'Erika Alt',
          birthDate: '1980-01-02',
          birthPlace: 'Bonn',
          residence: 'Bonn',
          nationality: 'deutsch',
          ownershipPct: '40.00',
          isPep: false,
        },
        after: {
          fullName: 'Erika Muster',
          birthDate: '1981-03-04',
          birthPlace: 'Berlin',
          residence: 'Hamburg',
          nationality: 'deutsch',
          ownershipPct: 51.25,
          isPep: true,
          invalidatedIdentityDocuments: 2,
        },
      }),
    );
  });

  it('verwirft eine Personenkorrektur bei paralleler Freigabe vollständig', async () => {
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'IN_REVIEW',
          client: { kind: 'JURPERS' },
          beneficialOwners: [
            {
              id: '33333333-3333-4333-8333-333333333333',
              fullName: 'Erika Muster',
              birthDate: null,
              birthPlace: null,
              residence: null,
              nationality: null,
              ownershipPct: null,
              isPep: false,
            },
          ],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      gwgBeneficialOwner: {
        update: vi.fn(),
      },
    };
    runWithStaffOn(tx);
    const data = formData();
    data.set('ownerId', '33333333-3333-4333-8333-333333333333');
    data.set('fullName', 'Erika Neu');
    data.set('birthDate', '1980-01-02');
    data.set('birthPlace', 'Berlin');
    data.set('residence', 'Musterstraße 1, 10115 Berlin');
    data.set('nationality', 'deutsch');
    data.set('isPep', 'false');
    data.set(
      'expectedRevision',
      gwgBeneficialOwnerRevision({
        id: '33333333-3333-4333-8333-333333333333',
        fullName: 'Erika Muster',
        birthDate: null,
        birthPlace: null,
        residence: null,
        nationality: null,
        ownershipPct: null,
        isPep: false,
      }),
    );

    const result = await updateBeneficialOwnerAction(null, data);

    expect(result.ok).toBe(false);
    expect(result.error).toContain('parallel geändert');
    expect(tx.gwgBeneficialOwner.update).not.toHaveBeenCalled();
    expect(m.evidenceRecord).not.toHaveBeenCalled();
  });

  it('entfernt ausgeschiedene Berechtigte nur aus dem neuen Snapshot und entbestätigt deren Ausweis', async () => {
    const ownerId = '33333333-3333-4333-8333-333333333333';
    const owner = {
      id: ownerId,
      fullName: 'Erika Muster',
      birthDate: new Date('1980-01-02T00:00:00.000Z'),
      birthPlace: 'Berlin',
      residence: 'Berlin',
      nationality: 'deutsch',
      ownershipPct: '50.00',
      isPep: false,
    };
    const document = {
      ...validDocument('PERSONALAUSWEIS'),
      beneficialOwnerSubjectId: null,
      representativeSubjectId: null,
      verifiedAt: null,
      identityAssignmentConfirmedAt: null,
      identityAssignmentConfirmedBy: null,
    };
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'IN_REVIEW',
          client: { kind: 'JURPERS' },
          representatives: [],
          beneficialOwners: [owner],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      gwgBeneficialOwner: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
      gwgRepresentative: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      gwgIdDocument: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([{ ...document, beneficialOwnerSubjectId: ownerId }])
          .mockResolvedValueOnce([document]),
        count: vi.fn().mockResolvedValue(1),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };
    runWithStaffOn(tx);
    const data = formData();
    data.set('ownerId', ownerId);
    data.set('expectedRevision', gwgBeneficialOwnerRevision(owner));

    const result = await removeBeneficialOwnerAction(null, data);

    expect(result).toEqual({
      ok: true,
      savedAt: expect.any(Number),
      removedOwnerId: ownerId,
      reviewReset: true,
      invalidatedIdentitySets: [
        {
          documentSetId: document.documentSetId,
          previousRevision: gwgIdentityDocumentSetRevision([
            { ...document, beneficialOwnerSubjectId: ownerId },
          ]),
          revision: gwgIdentityDocumentSetRevision([document]),
        },
      ],
    });
    // Zuordnung und Bestätigung in einem UPDATE: siehe detachPersonIdentityDocumentsTx.
    expect(tx.gwgIdDocument.updateMany.mock.calls[0]).toEqual([
      {
        where: {
          gwgCheckId: CHECK_ID,
          supersededAt: null,
          beneficialOwnerSubjectId: { in: [ownerId] },
        },
        data: {
          beneficialOwnerSubjectId: null,
          identityAssignmentConfirmedAt: null,
          identityAssignmentConfirmedBy: null,
          verifiedAt: null,
        },
      },
    ]);
    expect(tx.gwgBeneficialOwner.deleteMany).toHaveBeenCalledWith({
      where: { id: ownerId, gwgCheckId: CHECK_ID },
    });
    expect(m.evidenceRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'gwg.owner.remove',
        before: expect.objectContaining({ fullName: 'Erika Muster' }),
        after: expect.objectContaining({
          removedFromCurrentSnapshot: true,
          invalidatedIdentityDocuments: 1,
        }),
      }),
    );
  });

  it('GWG-IDENTIFICATION-EVIDENCE-001: ordnet einen neuen Ausweis zu, ohne ihn automatisch zu bestätigen', async () => {
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'DRAFT',
          representativeNames: ['Rey Koxha'],
          representatives: [
            { id: '33333333-3333-4333-8333-333333333333', fullName: 'Rey Koxha', position: 0 },
          ],
          client: { id: CLIENT_ID, name: 'Muster GbR', kind: 'PERSGES' },
          beneficialOwners: [{ id: '33333333-3333-4333-8333-333333333333', fullName: 'Rey Koxha' }],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      document: {
        findFirst: vi.fn().mockResolvedValue({ id: '55555555-5555-4555-8555-555555555555' }),
      },
      gwgIdDocument: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockResolvedValue({ id: '66666666-6666-4666-8666-666666666666' }),
      },
    };
    runWithStaffOn(tx);
    const data = formData('PERSGES');
    data.set('type', 'PERSONALAUSWEIS');
    data.set('subjectKey', 'representative:33333333-3333-4333-8333-333333333333');
    data.set('number', 'L01X00T47');
    data.set('issuedBy', 'Stadt Berlin');
    data.set('issueDate', '2025-01-01');
    data.set('expiryDate', '2035-01-01');
    data.set('documentId', '55555555-5555-4555-8555-555555555555');

    const result = await addIdDocumentAction(null, data);

    expect(result).toEqual({ ok: true });
    expect(tx.gwgIdDocument.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        gwgCheckId: CHECK_ID,
        type: 'PERSONALAUSWEIS',
        ownerName: 'Rey Koxha',
        documentId: '55555555-5555-4555-8555-555555555555',
        verifiedAt: null,
        identityAssignmentConfirmedAt: null,
        identityAssignmentConfirmedBy: null,
      }),
    });
    expect(m.organizeGwgDocuments).toHaveBeenCalledWith(expect.anything(), {
      tenantId: 'tenant-1',
      clientId: CLIENT_ID,
      createdByStaff: 'staff-1',
      documents: [
        {
          documentId: '55555555-5555-4555-8555-555555555555',
          personName: 'Rey Koxha',
        },
      ],
    });
  });

  it('blockiert zukünftige und widersprüchliche Ausweisdaten vor dem Datenbankzugriff', async () => {
    const future = formData();
    future.set('type', 'PERSONALAUSWEIS');
    future.set('subjectKey', 'representative:33333333-3333-4333-8333-333333333333');
    future.set('issueDate', '9999-01-01');
    future.set('expiryDate', '9999-02-01');
    future.set('documentId', '55555555-5555-4555-8555-555555555555');

    expect(await addIdDocumentAction(null, future)).toMatchObject({
      ok: false,
      error: expect.stringContaining('Zukunft'),
    });
    expect(m.withStaff).not.toHaveBeenCalled();

    const reversed = formData();
    reversed.set('type', 'PERSONALAUSWEIS');
    reversed.set('subjectKey', 'representative:33333333-3333-4333-8333-333333333333');
    reversed.set('issueDate', '2025-01-02');
    reversed.set('expiryDate', '2025-01-01');
    reversed.set('documentId', '55555555-5555-4555-8555-555555555555');

    expect(await addIdDocumentAction(null, reversed)).toMatchObject({
      ok: false,
      error: expect.stringContaining('vor dem Ausstellungsdatum'),
    });
    expect(m.withStaff).not.toHaveBeenCalled();
  });

  it('vertraut bei der Ausweiszuordnung keinem frei erfundenen Browserwert', async () => {
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'DRAFT',
          representativeNames: ['Rey Koxha'],
          representatives: [
            { id: '33333333-3333-4333-8333-333333333333', fullName: 'Rey Koxha', position: 0 },
          ],
          client: { id: CLIENT_ID, name: 'Muster GbR', kind: 'PERSGES' },
          beneficialOwners: [],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      document: { findFirst: vi.fn() },
      gwgIdDocument: { create: vi.fn() },
    };
    runWithStaffOn(tx);
    const data = formData('PERSGES');
    data.set('type', 'PERSONALAUSWEIS');
    data.set('subjectKey', 'representative:peter%20mustermann');
    data.set('number', 'L01X00T47');
    data.set('issuedBy', 'Stadt Berlin');
    data.set('expiryDate', '2035-01-01');
    data.set('documentId', '55555555-5555-4555-8555-555555555555');

    const result = await addIdDocumentAction(null, data);

    expect(result.ok).toBe(false);
    expect(result.error).toContain('gehört nicht mehr zu den erfassten');
    expect(tx.document.findFirst).not.toHaveBeenCalled();
    expect(tx.gwgIdDocument.create).not.toHaveBeenCalled();
  });

  // GWG-IDENTIFICATION-EVIDENCE-001: unveränderte Bestätigungs- und NULL-Abbildung.
  it('verknüpft einen Upload sofort und lässt noch ungeprüfte Metadaten offen', async () => {
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'DRAFT',
          representativeNames: ['Rey Koxha'],
          representatives: [
            { id: '33333333-3333-4333-8333-333333333333', fullName: 'Rey Koxha', position: 0 },
          ],
          client: { id: CLIENT_ID, name: 'Muster GbR', kind: 'PERSGES' },
          beneficialOwners: [],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      document: {
        findFirst: vi.fn().mockResolvedValue({ id: '55555555-5555-4555-8555-555555555555' }),
      },
      gwgIdDocument: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockResolvedValue({ id: '66666666-6666-4666-8666-666666666666' }),
      },
    };
    runWithStaffOn(tx);
    const data = formData('PERSGES');
    data.set('type', 'PERSONALAUSWEIS');
    data.set('subjectKey', 'representative:33333333-3333-4333-8333-333333333333');
    data.set('documentId', '55555555-5555-4555-8555-555555555555');

    const result = await addIdDocumentAction(null, data);

    expect(result).toEqual({ ok: true });
    expect(tx.gwgIdDocument.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        ownerName: 'Rey Koxha',
        documentId: '55555555-5555-4555-8555-555555555555',
        number: null,
        issuedBy: null,
        expiryDate: null,
        verifiedAt: null,
      }),
    });
  });

  it.each([
    { pages: 2, expected: { ok: true } },
    { pages: 1, expected: { ok: false, error: 'Die gewählte PDF-Seite existiert nicht.' } },
  ])(
    'P-13 GWG-IDENTIFICATION-EVIDENCE-001: zählt eine Alt-PDF ohne Upload-Seitenzahl vor der gesperrten Transaktion ($pages Seite[n])',
    async ({ pages, expected }) => {
      const documentId = '55555555-5555-4555-8555-555555555556';
      const versionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
      const pdf = await PDFDocument.create();
      for (let page = 0; page < pages; page += 1) pdf.addPage();
      const pdfBytes = Buffer.from(await pdf.save());
      const tx = {
        gwgCheck: {
          findFirst: vi.fn().mockResolvedValue({
            status: 'DRAFT',
            representativeNames: ['Rey Koxha'],
            representatives: [
              { id: '33333333-3333-4333-8333-333333333333', fullName: 'Rey Koxha', position: 0 },
            ],
            client: { id: CLIENT_ID, name: 'Muster GbR', kind: 'PERSGES' },
            beneficialOwners: [],
          }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        document: {
          findFirst: vi.fn().mockResolvedValue({
            id: documentId,
            title: 'Ausweis.pdf',
            mimeType: 'application/pdf',
            versions: [
              {
                id: versionId,
                storageBucket: 'gwg',
                storageKey: 'tenant-1/alt.pdf',
                storageVersionId: 's3-version-3',
                scanStatus: 'CLEAN',
                scanCompletedAt: new Date('2026-07-01T00:00:00Z'),
                sha256: createHash('sha256').update(pdfBytes).digest(),
                sizeBytes: BigInt(pdfBytes.length),
                pdfPageCount: null,
              },
            ],
          }),
        },
        gwgIdDocument: {
          findFirst: vi.fn().mockResolvedValue(null),
          findMany: vi.fn().mockResolvedValue([]),
          create: vi.fn().mockResolvedValue({ id: 'id-document-1' }),
          createMany: vi.fn(),
        },
      };
      runWithStaffOn(tx);
      m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
        fn(tx),
      );
      vi.mocked(fetchVerifiedObjectBytes).mockResolvedValueOnce(pdfBytes);
      const crop = { documentId, versionId, x: 0, y: 0, width: 1, height: 0.5, rotation: 0 };
      const data = formData('PERSGES');
      data.set('type', 'PERSONALAUSWEIS');
      data.set('subjectKey', 'representative:33333333-3333-4333-8333-333333333333');
      data.set('number', 'L01X00T47');
      data.set('issuedBy', 'Stadt Berlin');
      data.set('issueDate', '2025-01-01');
      data.set('expiryDate', '2035-01-01');
      data.append('documentIds', documentId);
      data.set(
        'viewports',
        JSON.stringify([
          { ...crop, side: 'front', page: 1 },
          { ...crop, side: 'back', page: 2 },
        ]),
      );

      expect(await addIdDocumentAction(null, data)).toEqual(expected);
      expect(fetchVerifiedObjectBytes).toHaveBeenCalledOnce();
      // Kurze Lesetransaktion, Zählung, dann die gesperrte Transaktion (K-02:
      // beide unter demselben Gate des Bausteins).
      expect(m.staffActionGuard).toHaveBeenCalledOnce();
      expect(m.withTenantContext).toHaveBeenCalledTimes(2);
      expect(vi.mocked(fetchVerifiedObjectBytes).mock.invocationCallOrder[0]).toBeLessThan(
        m.withTenantContext.mock.invocationCallOrder[1]!,
      );
      if (expected.ok) {
        expect(tx.gwgIdDocument.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            documentId,
            viewports: [expect.objectContaining({ page: 1 }), expect.objectContaining({ page: 2 })],
          }),
        });
      } else {
        expect(tx.gwgIdDocument.create).not.toHaveBeenCalled();
      }
    },
  );

  it('ordnet Vorder- und Rückseite aus der Akte einem gemeinsamen neuen Ausweissatz zu', async () => {
    const frontId = '55555555-5555-4555-8555-555555555555';
    const backId = '77777777-7777-4777-8777-777777777777';
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'DRAFT',
          representativeNames: ['Rey Koxha'],
          representatives: [
            { id: '33333333-3333-4333-8333-333333333333', fullName: 'Rey Koxha', position: 0 },
          ],
          client: { id: CLIENT_ID, name: 'Muster GbR', kind: 'PERSGES' },
          beneficialOwners: [],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      document: {
        findMany: vi.fn().mockResolvedValue([{ id: frontId }, { id: backId }]),
      },
      gwgIdDocument: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn(),
        createMany: vi.fn().mockResolvedValue({ count: 2 }),
      },
    };
    runWithStaffOn(tx);
    const data = formData('PERSGES');
    data.set('type', 'PERSONALAUSWEIS');
    data.set('subjectKey', 'representative:33333333-3333-4333-8333-333333333333');
    data.set('number', 'L01X00T47');
    data.set('issuedBy', 'Stadt Berlin');
    data.set('issueDate', '2025-01-01');
    data.set('expiryDate', '2035-01-01');
    data.append('documentIds', frontId);
    data.append('documentIds', backId);

    expect(await addIdDocumentAction(null, data)).toEqual({ ok: true });

    const created = tx.gwgIdDocument.createMany.mock.calls[0]![0].data as Array<{
      documentId: string;
      documentSetId: string;
      representativeSubjectId: string;
    }>;
    expect(created.map((entry) => entry.documentId)).toEqual([frontId, backId]);
    expect(created[0]!.documentSetId).toBe(created[1]!.documentSetId);
    expect(created[0]!.representativeSubjectId).toBe('33333333-3333-4333-8333-333333333333');
    expect(tx.gwgIdDocument.create).not.toHaveBeenCalled();
  });

  // Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001
  it('ersetzt einen Ausweissatz atomar und erhält die Originalbelege in der Akte', async () => {
    const replacementId = '55555555-5555-4555-8555-555555555555';
    const oldSetId = '77777777-7777-4777-8777-777777777777';
    const secondOldSetId = '77777777-7777-4777-8777-777777777778';
    const oldDocuments = [
      {
        id: '88888888-8888-4888-8888-888888888881',
        documentSetId: oldSetId,
        documentId: '99999999-9999-4999-8999-999999999991',
        type: 'PERSONALAUSWEIS',
        ownerName: 'Rey Koxha',
        naturalClientSubjectId: null,
        beneficialOwnerSubjectId: null,
        representativeSubjectId: '33333333-3333-4333-8333-333333333333',
        verifiedAt: new Date('2026-01-01T00:00:00Z'),
        identityAssignmentConfirmedAt: new Date('2026-01-01T00:00:00Z'),
      },
      {
        id: '88888888-8888-4888-8888-888888888882',
        documentSetId: oldSetId,
        documentId: '99999999-9999-4999-8999-999999999992',
        type: 'PERSONALAUSWEIS',
        ownerName: 'Rey Koxha',
        naturalClientSubjectId: null,
        beneficialOwnerSubjectId: null,
        representativeSubjectId: '33333333-3333-4333-8333-333333333333',
        verifiedAt: new Date('2026-01-01T00:00:00Z'),
        identityAssignmentConfirmedAt: new Date('2026-01-01T00:00:00Z'),
      },
      {
        id: '88888888-8888-4888-8888-888888888883',
        documentSetId: secondOldSetId,
        documentId: '99999999-9999-4999-8999-999999999993',
        type: 'REISEPASS',
        ownerName: 'Rey Koxha',
        naturalClientSubjectId: null,
        beneficialOwnerSubjectId: null,
        representativeSubjectId: '33333333-3333-4333-8333-333333333333',
        verifiedAt: new Date('2026-01-01T00:00:00Z'),
        identityAssignmentConfirmedAt: new Date('2026-01-01T00:00:00Z'),
      },
    ];
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'DRAFT',
          representatives: [
            { id: '33333333-3333-4333-8333-333333333333', fullName: 'Rey Koxha', position: 0 },
          ],
          client: { id: CLIENT_ID, name: 'Muster GbR', kind: 'PERSGES' },
          beneficialOwners: [],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      gwgIdDocument: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue(oldDocuments),
        updateMany: vi.fn().mockResolvedValue({ count: 3 }),
        create: vi.fn().mockResolvedValue({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }),
      },
    };
    runWithStaffOn(tx);
    const data = formData('PERSGES');
    data.set('type', 'PERSONALAUSWEIS');
    data.set('subjectKey', 'representative:33333333-3333-4333-8333-333333333333');
    data.set('number', 'NEU123');
    data.set('issuedBy', 'Stadt Berlin');
    data.set('issueDate', '2026-01-01');
    data.set('expiryDate', '2036-01-01');
    data.set('documentId', replacementId);
    data.set('replacementMode', 'set');
    data.set('replaceDocumentSetId', oldSetId);
    data.set('shownIdentitySets', shownIdentitySets(oldDocuments));

    expect(await addIdDocumentAction(null, data)).toEqual({ ok: true, reviewReset: false });
    expect(tx.gwgIdDocument.updateMany).toHaveBeenCalledWith({
      where: {
        gwgCheckId: CHECK_ID,
        id: { in: oldDocuments.map((document) => document.id) },
        supersededAt: null,
      },
      data: {
        supersededAt: expect.any(Date),
        supersededByDocumentSetId: expect.any(String),
      },
    });
    expect(tx.gwgIdDocument.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ documentId: replacementId, number: 'NEU123' }),
    });
    expect(m.evidenceRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ action: 'gwg.id_document.replace' }),
    );
  });

  // Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001
  it('legt aus einem Doppelbestand bewusst genau einen Ausweissatz als aktuell fest', async () => {
    const selectedSetId = '77777777-7777-4777-8777-777777777777';
    const oldSetId = '77777777-7777-4777-8777-777777777778';
    const representativeSubjectId = '33333333-3333-4333-8333-333333333333';
    const selectedDocument = {
      id: '88888888-8888-4888-8888-888888888881',
      documentSetId: selectedSetId,
      documentId: '99999999-9999-4999-8999-999999999991',
      type: 'PERSONALAUSWEIS',
      naturalClientSubjectId: null,
      beneficialOwnerSubjectId: null,
      representativeSubjectId,
    };
    const oldDocuments = [
      {
        id: '88888888-8888-4888-8888-888888888882',
        documentSetId: oldSetId,
        documentId: '99999999-9999-4999-8999-999999999992',
        type: 'REISEPASS',
      },
      {
        id: '88888888-8888-4888-8888-888888888883',
        documentSetId: oldSetId,
        documentId: '99999999-9999-4999-8999-999999999993',
        type: 'REISEPASS',
      },
    ];
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          client: { kind: 'JURPERS' },
          status: 'IN_REVIEW',
          representatives: [],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      gwgIdDocument: {
        findMany: vi
          .fn()
          .mockResolvedValue([selectedDocument, ...oldDocuments])
          .mockResolvedValueOnce([selectedDocument]),
        updateMany: vi.fn().mockResolvedValue({ count: 2 }),
      },
    };
    runWithStaffOn(tx);
    const data = formData();
    data.set('documentSetId', selectedSetId);
    data.set('shownIdentitySets', shownIdentitySets([selectedDocument, ...oldDocuments]));

    expect(await selectCurrentIdentityDocumentSetAction(null, data)).toEqual({
      ok: true,
      reviewReset: true,
    });
    expect(tx.gwgIdDocument.updateMany).toHaveBeenCalledWith({
      where: {
        gwgCheckId: CHECK_ID,
        id: { in: oldDocuments.map((document) => document.id) },
        supersededAt: null,
      },
      data: {
        supersededAt: expect.any(Date),
        supersededByDocumentSetId: selectedSetId,
      },
    });
    expect(m.evidenceRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'gwg.id_document.make_current',
        resourceId: selectedSetId,
      }),
    );
  });

  // Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001
  it('ersetzt alle bisherigen Registernachweise desselben Typs', async () => {
    const replacementId = '55555555-5555-4555-8555-555555555555';
    const oldDocument = {
      id: '88888888-8888-4888-8888-888888888881',
      documentSetId: '77777777-7777-4777-8777-777777777777',
      documentId: '99999999-9999-4999-8999-999999999991',
      type: 'HANDELSREGISTERAUSZUG',
      ownerName: 'Muster GmbH',
      naturalClientSubjectId: null,
      beneficialOwnerSubjectId: null,
      representativeSubjectId: null,
      verifiedAt: null,
      identityAssignmentConfirmedAt: null,
    };
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'IN_REVIEW',
          representatives: [],
          client: { id: CLIENT_ID, name: 'Muster GmbH', kind: 'JURPERS' },
          beneficialOwners: [],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      gwgIdDocument: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([oldDocument]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        create: vi.fn().mockResolvedValue({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }),
      },
    };
    runWithStaffOn(tx);
    const data = formData();
    data.set('type', 'HANDELSREGISTERAUSZUG');
    data.set('documentId', replacementId);
    data.set('replacementMode', 'type');
    data.append('replacedDocumentIds', oldDocument.id);

    expect(await addIdDocumentAction(null, data)).toEqual({ ok: true, reviewReset: true });
    expect(tx.gwgIdDocument.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          gwgCheckId: CHECK_ID,
          type: 'HANDELSREGISTERAUSZUG',
          supersededAt: null,
        },
      }),
    );
    expect(tx.gwgIdDocument.updateMany).toHaveBeenCalledWith({
      where: { gwgCheckId: CHECK_ID, id: { in: [oldDocument.id] }, supersededAt: null },
      data: {
        supersededAt: expect.any(Date),
        supersededByDocumentSetId: expect.any(String),
      },
    });
    expect(m.evidenceRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ action: 'gwg.evidence.replace' }),
    );
  });

  // Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001
  it('blockiert mehr als zwei Dateien in einem neuen Ausweissatz vor jedem DB-Zugriff', async () => {
    const data = formData();
    data.set('type', 'PERSONALAUSWEIS');
    data.set('subjectKey', 'representative:33333333-3333-4333-8333-333333333333');
    data.append('documentIds', '55555555-5555-4555-8555-555555555551');
    data.append('documentIds', '55555555-5555-4555-8555-555555555552');
    data.append('documentIds', '55555555-5555-4555-8555-555555555553');

    const result = await addIdDocumentAction(null, data);

    // R-12: dieselbe Meldung, zusätzlich am Feld der Auswahl.
    expect(result).toEqual({
      ok: false,
      error: expect.stringContaining('höchstens zwei Dateien'),
      errorCode: 'VALIDATION_ERROR',
      fieldErrors: { documentIds: [expect.stringContaining('höchstens zwei Dateien')] },
    });
    expect(m.staffActionGuard).not.toHaveBeenCalled();
    expect(m.withTenantContext).not.toHaveBeenCalled();
  });

  // Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001
  it('entfernt nur die aktive GwG-Zuordnung und entbestätigt die verbleibende Ausweisseite', async () => {
    const evidenceId = '88888888-8888-4888-8888-888888888881';
    const documentId = '99999999-9999-4999-8999-999999999991';
    const setId = '77777777-7777-4777-8777-777777777777';
    const evidence = {
      id: evidenceId,
      documentId,
      documentSetId: setId,
      type: 'PERSONALAUSWEIS',
      ownerName: 'Rey Koxha',
      naturalClientSubjectId: null,
      beneficialOwnerSubjectId: null,
      representativeSubjectId: '33333333-3333-4333-8333-333333333333',
    };
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({ client: { kind: 'JURPERS' }, status: 'IN_REVIEW' }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      gwgIdDocument: {
        findFirst: vi.fn().mockResolvedValue(evidence),
        findMany: vi.fn().mockResolvedValue([evidence]),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    runWithStaffOn(tx);
    const data = formData();
    data.set('gwgIdDocumentId', evidenceId);
    data.set('shownIdentitySets', shownIdentitySets([evidence]));

    expect(await removeGwgEvidenceLinkAction(null, data)).toMatchObject({
      ok: true,
      reviewReset: true,
    });
    expect(tx.gwgIdDocument.deleteMany).toHaveBeenCalledWith({
      where: { id: evidenceId, gwgCheckId: CHECK_ID, supersededAt: null },
    });
    expect(tx.gwgIdDocument.updateMany).toHaveBeenCalledWith({
      where: { gwgCheckId: CHECK_ID, documentSetId: setId, supersededAt: null },
      data: {
        identityAssignmentConfirmedAt: null,
        identityAssignmentConfirmedBy: null,
        verifiedAt: null,
      },
    });
    expect(m.evidenceRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'gwg.id_document.unlink',
        after: expect.objectContaining({ documentId, documentRetainedInClientFile: true }),
      }),
    );
    expect((tx as { document?: unknown }).document).toBeUndefined();
  });

  it('meldet einen bereits zugeordneten Aktenbeleg klar statt eines stillen Erfolgs', async () => {
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'IN_REVIEW',
          representativeNames: ['Rey Koxha'],
          representatives: [
            { id: '33333333-3333-4333-8333-333333333333', fullName: 'Rey Koxha', position: 0 },
          ],
          client: { id: CLIENT_ID, name: 'Muster GbR', kind: 'PERSGES' },
          beneficialOwners: [],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      document: {
        findFirst: vi.fn().mockResolvedValue({ id: '55555555-5555-4555-8555-555555555555' }),
      },
      gwgIdDocument: {
        findFirst: vi.fn().mockResolvedValue({
          id: '66666666-6666-4666-8666-666666666666',
          type: 'GESELLSCHAFTSVERTRAG',
        }),
        create: vi.fn(),
      },
    };
    runWithStaffOn(tx);
    const data = formData('PERSGES');
    data.set('type', 'PERSONALAUSWEIS');
    data.set('subjectKey', 'representative:33333333-3333-4333-8333-333333333333');
    data.set('documentId', '55555555-5555-4555-8555-555555555555');

    const result = await addIdDocumentAction(null, data);

    expect(result.ok).toBe(false);
    expect(result.error).toContain('bereits zugeordnet');
    expect(tx.gwgCheck.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.gwgIdDocument.create).not.toHaveBeenCalled();
    expect(m.evidenceRecord).not.toHaveBeenCalled();
  });

  it('durchsucht ältere unverknüpfte GwG-Belege serverseitig und begrenzt die Antwort', async () => {
    const matches = Array.from({ length: 51 }, (_, index) => ({
      id: `${String(index + 1).padStart(8, '0')}-1111-4111-8111-111111111111`,
      title: `Ausweis ${index + 1}`,
      createdAt: new Date(Date.UTC(2026, 6, 15, 0, index)),
    }));
    m.findCleanGwgDocuments.mockResolvedValue(matches);
    const tx = {
      gwgCheck: { findFirst: vi.fn().mockResolvedValue({ id: CHECK_ID }) },
    };
    runWithStaffOn(tx);

    const result = await searchUnlinkedGwgDocumentsAction({
      checkId: CHECK_ID,
      clientId: CLIENT_ID,
      query: 'alter ausweis',
    });

    expect(result.ok).toBe(true);
    expect(result.documents).toHaveLength(50);
    expect(result.limited).toBe(true);
    expect(m.findCleanGwgDocuments).toHaveBeenCalledWith(tx, {
      tenantId: 'tenant-1',
      clientId: CLIENT_ID,
      query: 'alter ausweis',
      excludeLinkedCheckId: CHECK_ID,
      limit: 51,
    });
  });

  it('ergänzt eine Akten-Datei und führt einen offenen Alt-Satz vollständig zusammen', async () => {
    const targetSetId = '99999999-9999-4999-8999-999999999999';
    const sourceSetId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const targetDocumentId = '55555555-5555-4555-8555-555555555555';
    const sourceFrontId = '66666666-6666-4666-8666-666666666666';
    const representativeId = '33333333-3333-4333-8333-333333333333';
    const row = (id: string, documentSetId: string, documentId: string, confirmed: boolean) => ({
      id,
      documentSetId,
      type: 'PERSONALAUSWEIS',
      ownerName: 'Rey Koxha',
      documentId,
      number: 'L01X00T47',
      issuedBy: 'Stadt Berlin',
      issueDate: new Date('2025-01-01T00:00:00.000Z'),
      expiryDate: new Date('2035-01-01T00:00:00.000Z'),
      naturalClientSubjectId: null,
      beneficialOwnerSubjectId: null,
      representativeSubjectId: representativeId,
      identityAssignmentConfirmedAt: confirmed ? DATABASE_NOW : null,
      identityAssignmentConfirmedBy: confirmed ? 'staff-1' : null,
      verifiedAt: confirmed ? DATABASE_NOW : null,
      document: {
        tenantId: 'tenant-1',
        clientId: CLIENT_ID,
        classification: 'GWG_EVIDENCE',
        deletedAt: null,
        gwgDestructionRequestedAt: null,
        gwgDestroyedAt: null,
      },
    });
    const existing = [
      row('10000000-0000-4000-8000-000000000001', targetSetId, targetDocumentId, true),
      row('10000000-0000-4000-8000-000000000002', sourceSetId, sourceFrontId, false),
    ];
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(0),
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({ client: { kind: 'JURPERS' }, status: 'IN_REVIEW' }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      gwgIdDocument: {
        findMany: vi.fn().mockResolvedValue(existing),
        updateMany: vi.fn().mockResolvedValue({ count: 2 }),
        createMany: vi.fn(),
      },
    };
    runWithStaffOn(tx);
    const data = formData();
    data.set('targetDocumentSetId', targetSetId);
    data.append('documentIds', sourceFrontId);
    data.set('shownIdentitySets', shownIdentitySets(existing));

    const result = await extendIdentityDocumentSetAction(null, data);

    expect(result).toMatchObject({ ok: true, reviewReset: true });
    expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
    expect(m.lockCleanGwgDocuments).toHaveBeenCalledWith(tx, {
      tenantId: 'tenant-1',
      clientId: CLIENT_ID,
      documentIds: [targetDocumentId, sourceFrontId],
    });
    expect(tx.gwgIdDocument.updateMany).toHaveBeenCalledWith({
      where: {
        gwgCheckId: CHECK_ID,
        id: { in: existing.map((entry) => entry.id) },
        documentSetId: { in: [targetSetId, sourceSetId] },
      },
      data: expect.objectContaining({
        documentSetId: targetSetId,
        representativeSubjectId: representativeId,
        identityAssignmentConfirmedAt: null,
        identityAssignmentConfirmedBy: null,
        verifiedAt: null,
      }),
    });
    expect(tx.gwgIdDocument.createMany).not.toHaveBeenCalled();
    expect(m.evidenceRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'gwg.id_document.set_files_update',
        resourceId: targetSetId,
        after: expect.objectContaining({ mergedDocumentSetIds: [sourceSetId] }),
      }),
    );
  });

  it('verhindert die Zusammenführung eines bereits bestätigten Quellsatzes', async () => {
    const targetSetId = '99999999-9999-4999-8999-999999999999';
    const sourceSetId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const sourceDocumentId = '66666666-6666-4666-8666-666666666666';
    const document = (
      id: string,
      documentSetId: string,
      documentId: string,
      confirmed: boolean,
    ) => ({
      id,
      documentSetId,
      type: 'PERSONALAUSWEIS',
      ownerName: 'Rey Koxha',
      documentId,
      number: 'L01X00T47',
      issuedBy: 'Stadt Berlin',
      issueDate: new Date('2025-01-01T00:00:00.000Z'),
      expiryDate: new Date('2035-01-01T00:00:00.000Z'),
      naturalClientSubjectId: null,
      beneficialOwnerSubjectId: null,
      representativeSubjectId: '33333333-3333-4333-8333-333333333333',
      identityAssignmentConfirmedAt: confirmed ? DATABASE_NOW : null,
      identityAssignmentConfirmedBy: confirmed ? 'staff-1' : null,
      verifiedAt: confirmed ? DATABASE_NOW : null,
      document: {
        tenantId: 'tenant-1',
        clientId: CLIENT_ID,
        classification: 'GWG_EVIDENCE',
        deletedAt: null,
        gwgDestructionRequestedAt: null,
        gwgDestroyedAt: null,
      },
    });
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(0),
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({ client: { kind: 'JURPERS' }, status: 'DRAFT' }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      gwgIdDocument: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            document(
              '10000000-0000-4000-8000-000000000001',
              targetSetId,
              '55555555-5555-4555-8555-555555555555',
              false,
            ),
            document('10000000-0000-4000-8000-000000000002', sourceSetId, sourceDocumentId, true),
          ]),
        updateMany: vi.fn(),
        createMany: vi.fn(),
      },
    };
    runWithStaffOn(tx);
    const data = formData();
    data.set('targetDocumentSetId', targetSetId);
    data.append('documentIds', sourceDocumentId);

    const result = await extendIdentityDocumentSetAction(null, data);

    expect(result.ok).toBe(false);
    expect(result.error).toContain('bereits bestätigter Ausweissatz');
    expect(m.lockCleanGwgDocuments).not.toHaveBeenCalled();
    expect(tx.gwgIdDocument.updateMany).not.toHaveBeenCalled();
    expect(tx.gwgIdDocument.createMany).not.toHaveBeenCalled();
    expect(m.evidenceRecord).not.toHaveBeenCalled();
  });

  it('verwirft veraltete Ausweisdaten ohne die aktuelle Zuordnung zu überschreiben', async () => {
    const documentSetId = '99999999-9999-4999-8999-999999999999';
    const currentDocument = {
      ...validDocument('PERSONALAUSWEIS'),
      id: '77777777-7777-4777-8777-777777777777',
      documentSetId,
    };
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'DRAFT',
          representativeNames: ['Rey Koxha'],
          representatives: [
            { id: '33333333-3333-4333-8333-333333333333', fullName: 'Rey Koxha', position: 0 },
          ],
          client: { id: CLIENT_ID, name: 'Muster GbR', kind: 'PERSGES' },
          beneficialOwners: [],
          idDocuments: [currentDocument],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      gwgIdDocument: { updateMany: vi.fn() },
    };
    runWithStaffOn(tx);
    const data = formData('PERSGES');
    data.set('documentSetId', documentSetId);
    data.set('type', 'PERSONALAUSWEIS');
    data.set('subjectKey', 'representative:33333333-3333-4333-8333-333333333333');
    data.set('number', 'NEU-123');
    data.set('issuedBy', 'Stadt Berlin');
    data.set('issueDate', '2025-01-01');
    data.set('expiryDate', '2035-01-01');
    data.set('expectedRevision', '{}');

    const result = await updateIdDocumentsAction(null, data);

    expect(result.ok).toBe(false);
    expect(result.error).toContain('zwischenzeitlich geändert');
    expect(tx.gwgCheck.updateMany).not.toHaveBeenCalled();
    expect(tx.gwgIdDocument.updateMany).not.toHaveBeenCalled();
    expect(m.lockCleanGwgDocuments).not.toHaveBeenCalled();
  });

  it('GWG-IDENTIFICATION-EVIDENCE-001: speichert Korrekturen unbestätigt und bestätigt den exakten Ausweissatz bis zum Ende des Berliner Ablauftags', async ({
    onTestFinished,
  }) => {
    const frontId = '77777777-7777-4777-8777-777777777777';
    const backId = '88888888-8888-4888-8888-888888888888';
    const documentSetId = '99999999-9999-4999-8999-999999999999';
    const oldDocument = (id: string) => ({
      id,
      gwgCheckId: CHECK_ID,
      documentSetId,
      documentId: `document-${id}`,
      type: 'PERSONALAUSWEIS',
      ownerName: 'Rey Koxha',
      number: 'ALT',
      issuedBy: 'Altbehörde',
      issueDate: null,
      expiryDate: new Date('2030-01-01T00:00:00.000Z'),
      verifiedAt: null,
      naturalClientSubjectId: null,
      beneficialOwnerSubjectId: null,
      representativeSubjectId: null,
      identityAssignmentConfirmedAt: null,
      identityAssignmentConfirmedBy: null,
      document: {
        id: `document-${id}`,
        tenantId: 'tenant-1',
        clientId: CLIENT_ID,
        classification: 'GWG_EVIDENCE',
        deletedAt: null,
        gwgDestructionRequestedAt: null,
        gwgDestroyedAt: null,
      },
    });
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'IN_REVIEW',
          representativeNames: ['Rey Koxha'],
          representatives: [
            { id: '33333333-3333-4333-8333-333333333333', fullName: 'Rey Koxha', position: 0 },
          ],
          client: { id: CLIENT_ID, name: 'Muster GbR', kind: 'PERSGES' },
          beneficialOwners: [],
          idDocuments: [oldDocument(frontId), oldDocument(backId)],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      gwgIdDocument: { updateMany: vi.fn().mockResolvedValue({ count: 2 }) },
    };
    runWithStaffOn(tx);
    const data = formData('PERSGES');
    data.set('documentSetId', documentSetId);
    data.set('type', 'PERSONALAUSWEIS');
    data.set('subjectKey', 'representative:33333333-3333-4333-8333-333333333333');
    data.set('number', 'NEU-123');
    data.set('issuedBy', 'Stadt Berlin');
    data.set('issueDate', '2025-01-01');
    data.set('expiryDate', '2035-01-01');
    data.set(
      'expectedRevision',
      gwgIdentityDocumentSetRevision([oldDocument(frontId), oldDocument(backId)]),
    );

    data.set('intent', 'confirm');
    data.set('expectedPersonState', identityPersonState({ fullName: 'Rey Koxha' }));
    const unsavedConfirmation = await updateIdDocumentsAction(null, data);
    expect(unsavedConfirmation).toMatchObject({
      ok: false,
      error: expect.stringContaining('zuerst speichern'),
    });
    expect(tx.gwgIdDocument.updateMany).not.toHaveBeenCalled();

    data.set('intent', 'save');
    const result = await updateIdDocumentsAction(null, data);

    expect(result).toEqual({
      ok: true,
      savedAt: expect.any(Number),
      verified: false,
      reviewReset: true,
      saved: {
        type: 'PERSONALAUSWEIS',
        subjectKey: 'representative:33333333-3333-4333-8333-333333333333',
        assignedKey: 'representative:33333333-3333-4333-8333-333333333333',
        ownerName: 'Rey Koxha',
        number: 'NEU-123',
        issuedBy: 'Stadt Berlin',
        issueDate: '2025-01-01',
        expiryDate: '2035-01-01',
      },
      revision: expect.any(String),
    });
    expect(tx.gwgCheck.updateMany).toHaveBeenCalledWith({
      where: { id: CHECK_ID, clientId: CLIENT_ID, status: 'IN_REVIEW', destroyedAt: null },
      data: { status: 'DRAFT', reviewSubmittedAt: null, reviewSubmittedBy: null },
    });
    expect(tx.gwgIdDocument.updateMany).toHaveBeenCalledWith({
      where: { documentSetId, gwgCheckId: CHECK_ID, supersededAt: null },
      data: expect.objectContaining({
        type: 'PERSONALAUSWEIS',
        ownerName: 'Rey Koxha',
        number: 'NEU-123',
        issuedBy: 'Stadt Berlin',
        issueDate: new Date('2025-01-01T00:00:00.000Z'),
        expiryDate: new Date('2035-01-01T00:00:00.000Z'),
        naturalClientSubjectId: null,
        beneficialOwnerSubjectId: null,
        representativeSubjectId: '33333333-3333-4333-8333-333333333333',
        identityAssignmentConfirmedAt: null,
        identityAssignmentConfirmedBy: null,
        verifiedAt: null,
      }),
    });

    const savedDocuments = [oldDocument(frontId), oldDocument(backId)].map((document) => ({
      ...document,
      number: 'NEU-123',
      issuedBy: 'Stadt Berlin',
      issueDate: new Date('2025-01-01'),
      expiryDate: new Date('2035-01-01'),
      representativeSubjectId: '33333333-3333-4333-8333-333333333333',
    }));
    tx.gwgCheck.findFirst.mockResolvedValue({
      status: 'DRAFT',
      representativeNames: ['Rey Koxha'],
      representatives: [
        { id: '33333333-3333-4333-8333-333333333333', fullName: 'Rey Koxha', position: 0 },
      ],
      client: { id: CLIENT_ID, name: 'Muster GbR', kind: 'PERSGES' },
      beneficialOwners: [],
      idDocuments: savedDocuments,
    });
    data.set('intent', 'confirm');
    data.set('expectedRevision', gwgIdentityDocumentSetRevision(savedDocuments));
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.setSystemTime(new Date('2035-01-01T22:59:59.999Z'));
    expect(await updateIdDocumentsAction(null, data)).toMatchObject({
      ok: true,
      verified: true,
      reviewReset: false,
    });
    expect(tx.gwgIdDocument.updateMany).toHaveBeenLastCalledWith({
      where: { documentSetId, gwgCheckId: CHECK_ID, supersededAt: null },
      data: expect.objectContaining({
        identityAssignmentConfirmedAt: expect.any(Date),
        identityAssignmentConfirmedBy: 'staff-1',
        verifiedAt: expect.any(Date),
      }),
    });
    vi.setSystemTime(new Date('2035-01-01T23:00:00.000Z'));
    tx.gwgIdDocument.updateMany.mockClear();
    expect(await updateIdDocumentsAction(null, data)).toMatchObject({
      ok: false,
      error: expect.stringContaining('Der Ausweis ist abgelaufen'),
    });
    expect(tx.gwgIdDocument.updateMany).not.toHaveBeenCalled();
  });
  it('F-05 GWG-IDENTIFICATION-EVIDENCE-001: meldet einen S3-Lesefehler beim Bestätigen als Speicherfehler statt „Nachweis neu erfassen“', async () => {
    const frontId = '77777777-7777-4777-8777-777777777771';
    const backId = '88888888-8888-4888-8888-888888888881';
    const documentSetId = '99999999-9999-4999-8999-999999999991';
    const versionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const savedDocument = (id: string, side: 'front' | 'back') => ({
      id,
      gwgCheckId: CHECK_ID,
      documentSetId,
      documentId: `document-${id}`,
      type: 'PERSONALAUSWEIS',
      ownerName: 'Rey Koxha',
      number: 'NEU-123',
      issuedBy: 'Stadt Berlin',
      issueDate: new Date('2025-01-01'),
      expiryDate: new Date('2035-01-01'),
      verifiedAt: null,
      naturalClientSubjectId: null,
      beneficialOwnerSubjectId: null,
      representativeSubjectId: '33333333-3333-4333-8333-333333333333',
      identityAssignmentConfirmedAt: null,
      identityAssignmentConfirmedBy: null,
      // A real crop of the PDF original: validation has to read the stored bytes.
      viewports: [
        {
          side,
          versionId,
          page: 1,
          x: side === 'front' ? 0 : 0.5,
          y: 0,
          width: 0.5,
          height: 1,
          rotation: 0,
        },
      ],
      document: {
        id: `document-${id}`,
        tenantId: 'tenant-1',
        clientId: CLIENT_ID,
        classification: 'GWG_EVIDENCE',
        deletedAt: null,
        gwgDestructionRequestedAt: null,
        gwgDestroyedAt: null,
      },
    });
    const savedDocuments = [savedDocument(frontId, 'front'), savedDocument(backId, 'back')];
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'DRAFT',
          representativeNames: ['Rey Koxha'],
          representatives: [
            { id: '33333333-3333-4333-8333-333333333333', fullName: 'Rey Koxha', position: 0 },
          ],
          client: { id: CLIENT_ID, name: 'Muster GbR', kind: 'PERSGES' },
          beneficialOwners: [],
          idDocuments: savedDocuments,
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      gwgIdDocument: { updateMany: vi.fn().mockResolvedValue({ count: 2 }) },
      document: {
        findFirst: vi.fn().mockResolvedValue({
          id: `document-${frontId}`,
          title: 'Ausweis.pdf',
          mimeType: 'application/pdf',
          versions: [
            {
              id: versionId,
              storageBucket: 'gwg',
              storageKey: 'tenant-1/ausweis.pdf',
              storageVersionId: 's3-version-1',
              scanStatus: 'CLEAN',
              scanCompletedAt: new Date('2026-07-01T00:00:00Z'),
              sha256: Buffer.alloc(32),
              sizeBytes: 42n,
            },
          ],
        }),
      },
    };
    runWithStaffOn(tx);
    // P-13: Die Vorabzählung liest in einer eigenen kurzen Lesetransaktion.
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
      fn(tx),
    );
    m.lockCleanGwgDocuments.mockResolvedValue(true);
    vi.mocked(fetchVerifiedObjectBytes).mockRejectedValueOnce(
      Object.assign(new Error('503 SlowDown'), { name: 'SlowDown' }),
    );
    const data = formData('PERSGES');
    data.set('documentSetId', documentSetId);
    data.set('type', 'PERSONALAUSWEIS');
    data.set('subjectKey', 'representative:33333333-3333-4333-8333-333333333333');
    data.set('number', 'NEU-123');
    data.set('issuedBy', 'Stadt Berlin');
    data.set('issueDate', '2025-01-01');
    data.set('expiryDate', '2035-01-01');
    data.set('expectedRevision', gwgIdentityDocumentSetRevision(savedDocuments));
    data.set('intent', 'confirm');
    data.set('expectedPersonState', identityPersonState({ fullName: 'Rey Koxha' }));

    const result = await updateIdDocumentsAction(null, data);

    expect(result).toMatchObject({
      ok: false,
      error:
        'Die Ausweisdatei konnte gerade nicht aus dem Dokumentenspeicher gelesen werden. Der Nachweis ist unverändert; bitte in einigen Minuten erneut versuchen.',
    });
    expect(tx.gwgIdDocument.updateMany).not.toHaveBeenCalled();
    expect(m.log.error).toHaveBeenCalledWith(
      expect.objectContaining({
        component: 'gwg-identity',
        documentId: `document-${frontId}`,
        causeName: 'SlowDown',
        cause: '503 SlowDown',
      }),
      'gwg-identity: Ausweisdatei im Dokumentenspeicher nicht lesbar',
    );
    // P-13: Der Objektspeicher wird vor der gesperrten Transaktion gelesen,
    // genau einmal für die gemeinsame Version beider Seiten.
    expect(fetchVerifiedObjectBytes).toHaveBeenCalledOnce();
    expect(m.staffActionGuard).toHaveBeenCalledOnce();
    expect(m.withTenantContext).toHaveBeenCalledTimes(2);
    expect(vi.mocked(fetchVerifiedObjectBytes).mock.invocationCallOrder[0]).toBeLessThan(
      m.withTenantContext.mock.invocationCallOrder[1]!,
    );
    expect(m.lockCleanGwgDocuments).toHaveBeenCalled();
  });
  it('P-13 GWG-IDENTIFICATION-EVIDENCE-001: bestätigt einen PDF-Ausschnitt mit beim Upload gespeicherter Seitenzahl ohne Speicherzugriff', async () => {
    const documentSetId = '99999999-9999-4999-8999-999999999992';
    const versionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
    const savedDocuments = (['front', 'back'] as const).map((side, index) => ({
      id: `7777777${index}-7777-4777-8777-777777777772`,
      gwgCheckId: CHECK_ID,
      documentSetId,
      documentId: 'document-pdf',
      type: 'PERSONALAUSWEIS',
      ownerName: 'Rey Koxha',
      number: 'NEU-123',
      issuedBy: 'Stadt Berlin',
      issueDate: new Date('2025-01-01'),
      expiryDate: new Date('2035-01-01'),
      verifiedAt: null,
      naturalClientSubjectId: null,
      beneficialOwnerSubjectId: null,
      representativeSubjectId: '33333333-3333-4333-8333-333333333333',
      identityAssignmentConfirmedAt: null,
      identityAssignmentConfirmedBy: null,
      viewports: [
        { side, versionId, page: index + 1, x: 0, y: 0, width: 1, height: 0.5, rotation: 0 },
      ],
      document: {
        id: 'document-pdf',
        tenantId: 'tenant-1',
        clientId: CLIENT_ID,
        classification: 'GWG_EVIDENCE',
        deletedAt: null,
        gwgDestructionRequestedAt: null,
        gwgDestroyedAt: null,
      },
    }));
    const pdfSource = (pdfPageCount: number) => ({
      id: 'document-pdf',
      title: 'Ausweis.pdf',
      mimeType: 'application/pdf',
      versions: [
        {
          id: versionId,
          storageBucket: 'gwg',
          storageKey: 'tenant-1/ausweis.pdf',
          storageVersionId: 's3-version-2',
          scanStatus: 'CLEAN',
          scanCompletedAt: new Date('2026-07-01T00:00:00Z'),
          sha256: Buffer.alloc(32),
          sizeBytes: 42n,
          pdfPageCount,
        },
      ],
    });
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'DRAFT',
          representativeNames: ['Rey Koxha'],
          representatives: [
            { id: '33333333-3333-4333-8333-333333333333', fullName: 'Rey Koxha', position: 0 },
          ],
          client: { id: CLIENT_ID, name: 'Muster GbR', kind: 'PERSGES' },
          beneficialOwners: [],
          idDocuments: savedDocuments,
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      gwgIdDocument: { updateMany: vi.fn().mockResolvedValue({ count: 2 }) },
      document: { findFirst: vi.fn().mockResolvedValue(pdfSource(2)) },
    };
    runWithStaffOn(tx);
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
      fn(tx),
    );
    const data = formData('PERSGES');
    data.set('documentSetId', documentSetId);
    data.set('type', 'PERSONALAUSWEIS');
    data.set('subjectKey', 'representative:33333333-3333-4333-8333-333333333333');
    data.set('number', 'NEU-123');
    data.set('issuedBy', 'Stadt Berlin');
    data.set('issueDate', '2025-01-01');
    data.set('expiryDate', '2035-01-01');
    data.set('expectedRevision', gwgIdentityDocumentSetRevision(savedDocuments));
    data.set('intent', 'confirm');
    data.set('expectedPersonState', identityPersonState({ fullName: 'Rey Koxha' }));

    expect(await updateIdDocumentsAction(null, data)).toMatchObject({ ok: true, verified: true });
    expect(fetchVerifiedObjectBytes).not.toHaveBeenCalled();

    // Dieselbe Entscheidung wie bisher: Seite 2 einer einseitigen PDF existiert nicht.
    tx.document.findFirst.mockResolvedValue(pdfSource(1));
    tx.gwgIdDocument.updateMany.mockClear();
    expect(await updateIdDocumentsAction(null, data)).toMatchObject({
      ok: false,
      error:
        'Die gespeicherte Ausweisansicht passt nicht mehr zur Quelle. Bitte den Nachweis neu erfassen.',
    });
    expect(tx.gwgIdDocument.updateMany).not.toHaveBeenCalled();
    expect(fetchVerifiedObjectBytes).not.toHaveBeenCalled();
  });
  it('speichert die Risikobewertung samt Review-Reset mit genau einem CAS-Update', async () => {
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          client: { kind: 'JURPERS' },
          status: 'IN_REVIEW',
          riskScore: 2,
          riskLevel: 'LOW',
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn(),
      },
    };
    runWithStaffOn(tx);

    const result = await saveRiskAnswersAction({
      checkId: CHECK_ID,
      clientId: CLIENT_ID,
      shownClientKind: 'JURPERS',
      answers: {
        jurisdiction: 0,
        industry: 1,
        pep: 0,
        cash_intensity: 0,
        transparency: 0,
        transaction_complexity: 0,
      },
      expectedRevision: gwgRiskRevision({
        riskAnswers: {},
        riskScore: 2,
        riskLevel: 'LOW',
      }),
    });

    expect(result).toEqual({
      ok: true,
      reviewReset: true,
      revision: expect.any(String),
      savedAt: expect.any(Number),
    });
    expect(tx.gwgCheck.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.gwgCheck.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: CHECK_ID, clientId: CLIENT_ID, status: 'IN_REVIEW' },
        data: expect.objectContaining({
          status: 'DRAFT',
          reviewSubmittedAt: null,
          reviewSubmittedBy: null,
          riskAnswers: expect.any(Object),
        }),
      }),
    );
    expect(tx.gwgCheck.update).not.toHaveBeenCalled();
  });

  it('speichert Rechtstr\u00e4gerdaten im Entwurf mit genau einem CAS-Update', async () => {
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'DRAFT',
          legalForm: 'GbR',
          registerNumber: null,
          registerAuthority: null,
          noRegisterEntry: true,
          representativeNames: ['Erika Muster'],
          representatives: [
            { id: '33333333-3333-4333-8333-333333333333', fullName: 'Erika Muster', position: 0 },
          ],
          beneficialOwners: [],
          ownershipStructureNotes: 'Alt',
          client: { kind: 'PERSGES' },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn(),
      },
    };
    runWithStaffOn(tx);
    const data = formData('PERSGES');
    data.set('legalForm', 'GbR');
    data.set('noRegisterEntry', 'on');
    data.set(
      'representativesJson',
      JSON.stringify([
        {
          id: '33333333-3333-4333-8333-333333333333',
          fullName: 'Erika Muster',
          isNew: false,
        },
      ]),
    );
    data.set('ownershipStructureNotes', 'Erika Muster kontrolliert die Gesellschaft.');
    data.set(
      'expectedRevision',
      gwgLegalEntityRevision({
        legalForm: 'GbR',
        registerNumber: null,
        registerAuthority: null,
        noRegisterEntry: true,
        representativeNames: ['Erika Muster'],
        representatives: [
          {
            id: '33333333-3333-4333-8333-333333333333',
            fullName: 'Erika Muster',
            position: 0,
          },
        ],
        ownershipStructureNotes: 'Alt',
      }),
    );

    const result = await saveLegalEntityDetailsAction(null, data);

    expect(result).toEqual({
      ok: true,
      savedAt: expect.any(Number),
      reviewReset: false,
      riskInvalidated: true,
      representativesChanged: false,
      representatives: [
        {
          id: '33333333-3333-4333-8333-333333333333',
          fullName: 'Erika Muster',
          position: 0,
          linkedBeneficialOwnerId: null,
        },
      ],
      details: {
        legalForm: 'GbR',
        registerNumber: null,
        registerAuthority: null,
        noRegisterEntry: true,
        representativeNames: ['Erika Muster'],
        ownershipStructureNotes: 'Erika Muster kontrolliert die Gesellschaft.',
      },
      revision: expect.any(String),
    });
    expect(tx.gwgCheck.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.gwgCheck.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: CHECK_ID, clientId: CLIENT_ID, status: 'DRAFT' },
        data: expect.objectContaining({
          status: 'DRAFT',
          representativeNames: ['Erika Muster'],
        }),
      }),
    );
    expect(tx.gwgCheck.update).not.toHaveBeenCalled();
  });

  it('erhält stabile Vertreter-IDs und legt ausgewählte neue Personen strukturiert an', async () => {
    const existingId = '33333333-3333-4333-8333-333333333333';
    const newId = '55555555-5555-4555-8555-555555555555';
    const linkedOwnerId = '66666666-6666-4666-8666-666666666666';
    const representativeDocument = {
      ...validDocument('PERSONALAUSWEIS', 'Erika Alt'),
      verifiedAt: null,
      representativeSubjectId: null,
      identityAssignmentConfirmedAt: null,
      identityAssignmentConfirmedBy: null,
    };
    const tx = {
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'DRAFT',
          legalForm: 'GbR',
          registerNumber: null,
          registerAuthority: null,
          noRegisterEntry: true,
          representativeNames: ['Erika Alt'],
          representatives: [{ id: existingId, fullName: 'Erika Alt', position: 0 }],
          beneficialOwners: [
            {
              id: linkedOwnerId,
              fullName: 'Peter Eigentümer',
              birthDate: new Date('1975-06-07T00:00:00.000Z'),
              birthPlace: 'Köln',
              residence: 'Köln',
              nationality: 'deutsch',
              isPep: false,
            },
          ],
          ownershipStructureNotes: 'Alt',
          client: { kind: 'PERSGES' },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      gwgIdDocument: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([
            { ...representativeDocument, representativeSubjectId: existingId },
          ])
          .mockResolvedValueOnce([representativeDocument]),
        count: vi.fn().mockResolvedValue(0),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      gwgRepresentative: {
        deleteMany: vi.fn(),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn(),
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    runWithStaffOn(tx);
    const data = formData('PERSGES');
    data.set('legalForm', 'GbR');
    data.set('noRegisterEntry', 'on');
    data.set('ownershipStructureNotes', 'Erika und Peter vertreten die Gesellschaft.');
    data.set(
      'representativesJson',
      JSON.stringify([
        { id: existingId, fullName: 'Erika Muster', isNew: false },
        {
          id: newId,
          fullName: 'Manipulierter Browsername',
          isNew: true,
          linkedBeneficialOwnerId: linkedOwnerId,
        },
      ]),
    );
    data.set(
      'expectedRevision',
      gwgLegalEntityRevision({
        legalForm: 'GbR',
        registerNumber: null,
        registerAuthority: null,
        noRegisterEntry: true,
        representativeNames: ['Erika Alt'],
        representatives: [{ id: existingId, fullName: 'Erika Alt', position: 0 }],
        ownershipStructureNotes: 'Alt',
      }),
    );

    const result = await saveLegalEntityDetailsAction(null, data);

    expect(result).toMatchObject({
      ok: true,
      representativesChanged: true,
      representatives: [
        {
          id: existingId,
          fullName: 'Erika Muster',
          position: 0,
          linkedBeneficialOwnerId: null,
        },
        {
          id: newId,
          fullName: 'Peter Eigentümer',
          position: 1,
          linkedBeneficialOwnerId: linkedOwnerId,
        },
      ],
      invalidatedIdentitySets: [
        {
          documentSetId: representativeDocument.documentSetId,
          previousRevision: gwgIdentityDocumentSetRevision([
            { ...representativeDocument, representativeSubjectId: existingId },
          ]),
          revision: gwgIdentityDocumentSetRevision([representativeDocument]),
        },
      ],
    });
    expect(tx.gwgIdDocument.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ representativeSubjectId: { in: [existingId] } }),
      }),
    );
    expect(tx.gwgRepresentative.update).not.toHaveBeenCalled();
    expect(
      (tx as typeof tx & { $executeRaw: ReturnType<typeof vi.fn> }).$executeRaw,
    ).toHaveBeenCalled();
    expect(tx.gwgRepresentative.createMany).toHaveBeenCalledWith({
      data: [
        {
          id: newId,
          gwgCheckId: CHECK_ID,
          fullName: 'Peter Eigentümer',
          position: 1,
          linkedBeneficialOwnerId: linkedOwnerId,
        },
      ],
    });
    expect(tx.gwgRepresentative.updateMany).toHaveBeenCalledWith({
      where: {
        id: newId,
        gwgCheckId: CHECK_ID,
        linkedBeneficialOwnerId: linkedOwnerId,
      },
      data: {
        fullName: 'Peter Eigentümer',
        birthDate: new Date('1975-06-07T00:00:00.000Z'),
        birthPlace: 'Köln',
        residence: 'Köln',
        nationality: 'deutsch',
        isPep: false,
      },
    });
    expect(tx.gwgRepresentative.deleteMany).not.toHaveBeenCalled();
    expect(tx.gwgCheck.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.gwgIdDocument.findMany.mock.invocationCallOrder[0]!,
    );
    expect(
      (tx as typeof tx & { $executeRaw: ReturnType<typeof vi.fn> }).$executeRaw.mock
        .invocationCallOrder[0],
    ).toBeLessThan(m.evidenceRecord.mock.invocationCallOrder[0]!);
  });
});

describe('GwG-Lifecycle-Lock', () => {
  it('nimmt den Mandanten-Lock vor dem Anlegen eines neuen Checks', async () => {
    const tx = makeStartCycleTx(null);
    runWithStaffOn(tx);

    await expect(startNewCheckCycleAction(null, formData())).resolves.toMatchObject({ ok: true });

    // startCheckCycle und der Defense-in-Depth-Helper fordern denselben
    // transaktionsgebundenen Advisory-Lock an; die Tx-lokale Deduplizierung
    // bezahlt dafür nur einen SQL-Roundtrip.
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.gwgCheck.create.mock.invocationCallOrder[0]!,
    );
  });

  it('erzeugt aus einer Ablehnung einen neuen Entwurf und kopiert keine alte Risikobewertung', async () => {
    const previous = completeCheck({ status: 'REJECTED', rejectedReason: 'Nachweise fehlen' });
    const tx = makeStartCycleTx(previous);
    runWithStaffOn(tx);
    const data = formData();
    data.set('expectedLatestCheckId', CHECK_ID);

    const result = await startNewCheckCycleAction(null, data);

    expect(result).toEqual({ ok: true, checkId: NEWER_CHECK_ID });
    expect(tx.gwgCheck.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant-1',
        clientId: CLIENT_ID,
        status: 'DRAFT',
        createdAt: DATABASE_NOW,
        predecessorCheckId: CHECK_ID,
        changeScope: 'ROUTINE',
      },
      select: { id: true },
    });
    expect(tx.gwgCheck.update).toHaveBeenCalledWith({
      where: { id: NEWER_CHECK_ID },
      data: expect.objectContaining({
        notes: 'Identifizierung vollständig.',
        legalForm: 'GmbH',
        registerNumber: 'HRB 12345',
      }),
    });
    const copiedCheckData = tx.gwgCheck.update.mock.calls[0]![0].data;
    expect(copiedCheckData).not.toHaveProperty('riskAnswers');
    expect(copiedCheckData).not.toHaveProperty('riskScore');
    expect(copiedCheckData).not.toHaveProperty('riskLevel');
    expect(tx.gwgBeneficialOwner.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          gwgCheckId: NEWER_CHECK_ID,
          fullName: 'Erika Muster',
          ownershipPct: 100,
        }),
      ],
    });
    expect(tx.gwgIdDocument.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({
          gwgCheckId: NEWER_CHECK_ID,
          type: 'HANDELSREGISTERAUSZUG',
          documentId: 'doc-HANDELSREGISTERAUSZUG',
        }),
      ]),
    });
    expect(tx.gwgCheck.create.mock.invocationCallOrder[0]).toBeLessThan(
      tx.gwgCheck.update.mock.invocationCallOrder[0]!,
    );
    expect(tx.gwgIdDocument.createMany.mock.invocationCallOrder[0]).toBeLessThan(
      m.evidenceRecord.mock.invocationCallOrder[0]!,
    );
  });

  it('übernimmt nur verwendbare Nachweis-Links und lässt Löschmarker am Altbeleg unverändert', async () => {
    const pending = validDocument('HANDELSREGISTERAUSZUG');
    const deleted = validDocument('TRANSPARENZREGISTER_AUSZUG');
    const previous = completeCheck({
      status: 'REJECTED',
      idDocuments: [
        validDocument('PERSONALAUSWEIS'),
        {
          ...pending,
          document: {
            ...pending.document,
            gwgDestructionRequestedAt: new Date('2026-07-15T14:00:00.000Z'),
          },
        },
        {
          ...deleted,
          document: {
            ...deleted.document,
            deletedAt: new Date('2026-07-15T14:00:00.000Z'),
          },
        },
      ],
    });
    const tx = makeStartCycleTx(previous);
    runWithStaffOn(tx);
    const data = formData();
    data.set('expectedLatestCheckId', CHECK_ID);

    const result = await startNewCheckCycleAction(null, data);

    expect(result).toEqual({ ok: true, checkId: NEWER_CHECK_ID });
    const copied = tx.gwgIdDocument.createMany.mock.calls[0]![0].data;
    expect(copied).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'PERSONALAUSWEIS',
          documentId: 'doc-PERSONALAUSWEIS',
        }),
        expect.objectContaining({ type: 'HANDELSREGISTERAUSZUG', documentId: null }),
        expect.objectContaining({ type: 'TRANSPARENZREGISTER_AUSZUG', documentId: null }),
      ]),
    );
    expect(pending.document.gwgDestructionRequestedAt).toBeNull();
    expect(deleted.document.deletedAt).toBeNull();
  });

  it('vergibt beim Kopieren pro altem Dokumentset genau eine neue check-lokale UUID', async () => {
    const front = validDocument('PERSONALAUSWEIS');
    const back = {
      ...front,
      id: 'id-PERSONALAUSWEIS-back',
      documentId: 'doc-PERSONALAUSWEIS-back',
      document: {
        ...front.document,
        id: 'doc-PERSONALAUSWEIS-back',
      },
    };
    const previous = completeCheck({
      status: 'REJECTED',
      idDocuments: [front, back, validDocument('HANDELSREGISTERAUSZUG')],
    });
    const tx = makeStartCycleTx(previous);
    runWithStaffOn(tx);
    const data = formData();
    data.set('expectedLatestCheckId', CHECK_ID);

    expect(await startNewCheckCycleAction(null, data)).toEqual({
      ok: true,
      checkId: NEWER_CHECK_ID,
    });

    const copied = tx.gwgIdDocument.createMany.mock.calls[0]![0].data as Array<{
      type: string;
      documentSetId: string;
    }>;
    const copiedPersonalIds = copied.filter((entry) => entry.type === 'PERSONALAUSWEIS');
    expect(copiedPersonalIds).toHaveLength(2);
    expect(copiedPersonalIds[0]!.documentSetId).toBe(copiedPersonalIds[1]!.documentSetId);
    expect(copiedPersonalIds[0]!.documentSetId).not.toBe(front.documentSetId);
    expect(copiedPersonalIds[0]!.documentSetId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('materialisiert einen bereits vernichteten Alt-Snapshot nicht erneut', async () => {
    const tx = makeStartCycleTx(
      completeCheck({
        status: 'EXPIRED',
        destroyedAt: new Date('2026-07-15T14:00:00.000Z'),
      }),
    );
    runWithStaffOn(tx);
    const data = formData();
    data.set('expectedLatestCheckId', CHECK_ID);

    const result = await startNewCheckCycleAction(null, data);

    expect(result).toEqual({ ok: true, checkId: NEWER_CHECK_ID });
    expect(tx.gwgCheck.update).not.toHaveBeenCalled();
    expect(tx.gwgBeneficialOwner.createMany).not.toHaveBeenCalled();
    expect(tx.gwgIdDocument.createMany).not.toHaveBeenCalled();
    expect(m.evidenceRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        after: expect.objectContaining({
          sourceDestroyed: true,
          copiedOwnerCount: 0,
          copiedDocumentCount: 0,
        }),
      }),
    );
  });

  it('weist einen Doppelklick mit veralteter Latest-ID vor dem Create ab', async () => {
    const tx = makeStartCycleTx(
      completeCheck({ id: NEWER_CHECK_ID, status: 'REJECTED', rejectedReason: 'Neuere Ablehnung' }),
    );
    runWithStaffOn(tx);
    const data = formData();
    data.set('expectedLatestCheckId', CHECK_ID);

    const result = await startNewCheckCycleAction(null, data);

    expect(result.ok).toBe(false);
    expect(result.error).toContain('zwischenzeitlich geändert');
    expect(tx.gwgCheck.create).not.toHaveBeenCalled();
  });

  it('startet neben einem bereits offenen Snapshot keinen zweiten Zyklus', async () => {
    const tx = makeStartCycleTx(completeCheck({ status: 'DRAFT' }));
    runWithStaffOn(tx);
    const data = formData();
    data.set('expectedLatestCheckId', CHECK_ID);

    const result = await startNewCheckCycleAction(null, data);

    expect(result.ok).toBe(false);
    expect(result.error).toContain('bereits eine bearbeitbare GwG-Prüfung');
    expect(tx.gwgCheck.create).not.toHaveBeenCalled();
  });

  it('terminalisiert bei einer Wiederholungsprüfung den verifizierten Altcheck und deaktiviert fail-closed', async () => {
    const tx = makeStartCycleTx(completeCheck({ status: 'VERIFIED' }), {
      invalidated: 1,
      deactivated: 1,
    });
    runWithStaffOn(tx);
    const data = formData();
    data.set('expectedLatestCheckId', CHECK_ID);

    const result = await startNewCheckCycleAction(null, data);

    expect(result).toEqual({ ok: true, checkId: NEWER_CHECK_ID });
    expect(tx.gwgCheck.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        clientId: CLIENT_ID,
        status: { in: ['DRAFT', 'IN_REVIEW', 'VERIFIED'] },
        destroyedAt: null,
        id: { not: NEWER_CHECK_ID },
      },
      data: { status: 'EXPIRED' },
    });
    expect(tx.client.updateMany).toHaveBeenCalledWith({
      where: { id: CLIENT_ID, tenantId: 'tenant-1', allowActive: true },
      data: { allowActive: false },
    });
    expect(tx.gwgCheck.update).toHaveBeenCalledTimes(1);
    expect(tx.gwgCheck.update).toHaveBeenCalledWith({
      where: { id: NEWER_CHECK_ID },
      data: expect.any(Object),
    });
  });
});

describe('submitCheckForReviewAction', () => {
  it('übergibt einen vollständigen Entwurf nachvollziehbar an den Berufsträger', async () => {
    const tx = makeTx(completeCheck({ status: 'DRAFT' }));
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
      fn(tx),
    );

    const result = await submitCheckForReviewAction(null, formData());

    expect(result).toEqual({ ok: true });
    expect(tx.gwgCheck.updateMany).toHaveBeenCalledWith({
      where: { id: CHECK_ID, clientId: CLIENT_ID, status: 'DRAFT' },
      data: expect.objectContaining({ status: 'IN_REVIEW', reviewSubmittedBy: 'staff-1' }),
    });
    expect(m.notifyMany).toHaveBeenCalledWith(
      tx,
      ['staff-1'],
      expect.objectContaining({ resourceId: CHECK_ID }),
    );
    expect(tx.clientResponsibility.findMany).toHaveBeenCalledWith({
      where: {
        clientId: CLIENT_ID,
        role: 'BERUFSTRAEGER',
        staff: { tenantId: 'tenant-1', active: true, isProfessional: true, roles: { some: {} } },
      },
      select: { staffId: true },
    });
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.gwgCheck.findFirst.mock.invocationCallOrder[0]!,
    );
  });

  it('übergibt einen älteren Entwurf bei einem neueren Snapshot nicht mehr', async () => {
    const tx = makeTx(completeCheck({ status: 'DRAFT' }));
    tx.gwgCheck.findFirst
      .mockResolvedValueOnce(completeCheck({ status: 'DRAFT' }))
      .mockResolvedValueOnce({ id: NEWER_CHECK_ID });
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
      fn(tx),
    );

    const result = await submitCheckForReviewAction(null, formData());

    expect(result.ok).toBe(false);
    expect(result.error).toContain('neuere GwG-Prüfung');
    expect(tx.gwgCheck.updateMany).not.toHaveBeenCalled();
    expect(m.notifyMany).not.toHaveBeenCalled();
  });

  it('weist einen unvollständigen Entwurf nicht zur Freigabe zu', async () => {
    const tx = makeTx(completeCheck({ status: 'DRAFT', legalForm: null }));
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
      fn(tx),
    );

    const result = await submitCheckForReviewAction(null, formData());

    expect(result.ok).toBe(false);
    expect(tx.gwgCheck.updateMany).not.toHaveBeenCalled();
    expect(m.notifyMany).not.toHaveBeenCalled();
  });
});

describe('verifyCheckAction – Rechtsträger-Gate', () => {
  it.each(['verify', 'reject'])(
    'GWG-RISK-REVIEW-001: %s holds lifecycle and reviewer locks before denying a revoked qualification',
    async (decision) => {
      const check = completeCheck();
      const tx = makeTx(check);
      tx.clientResponsibility.findFirst.mockResolvedValue(null);
      m.withTenantContext.mockImplementation(
        async (_ctx: unknown, work: (transaction: typeof tx) => unknown) => work(tx),
      );
      const data = verificationFormData(check);
      data.set('reason', 'Ausführliche Begründung der Ablehnung.');
      const result = await (decision === 'verify' ? verifyCheckAction : rejectCheckAction)(
        null,
        data,
      );
      expect(result).toMatchObject({
        ok: false,
        error: expect.stringContaining('zugeordnete Berufsträger'),
      });
      expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.$queryRaw.mock.invocationCallOrder[0]!,
      );
      expect(tx.$queryRaw.mock.invocationCallOrder[2]).toBeLessThan(
        tx.clientResponsibility.findFirst.mock.invocationCallOrder[0]!,
      );
      expect(tx.gwgCheck.findFirst).not.toHaveBeenCalled();
      expect(tx.gwgCheck.updateMany).not.toHaveBeenCalled();
      expect(m.evidenceRecord).not.toHaveBeenCalled();
    },
  );
  it('GWG-REVERIFICATION-VALIDITY-001 weist v1-Formulare ohne Statusänderung zum Neuladen zurück', async () => {
    const data = verificationFormData();
    data.delete('reviewSnapshotVersion');
    const result = await verifyCheckAction(null, data);
    expect(result).toEqual({
      ok: false,
      errorCode: 'CONFLICT',
      error: expect.stringContaining('Seite neu laden'),
    });
    expect(m.withTenantContext).not.toHaveBeenCalled();
    expect(m.evidenceRecord).not.toHaveBeenCalled();
  });
  it('materialisiert bei einem Legacy-IN_REVIEW keine fehlende Übergabe nachträglich', async () => {
    const check = completeCheck({ reviewSubmittedAt: null, reviewSubmittedBy: null });
    const tx = makeTx(check);
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
      fn(tx),
    );

    const result = await verifyCheckAction(null, verificationFormData(check));

    expect(result.ok).toBe(false);
    expect(result.error).toContain('dokumentierte Übergabe');
    expect(tx.gwgCheck.updateMany).not.toHaveBeenCalled();
    expect(tx.client.update).not.toHaveBeenCalled();
  });

  it('verifiziert keinen unvollständigen Rechtsträger', async () => {
    const check = completeCheck({
      legalForm: null,
      registerNumber: null,
      registerAuthority: null,
      representativeNames: [],
      ownershipStructureNotes: null,
    });
    const tx = makeTx(check);
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
      fn(tx),
    );

    const result = await verifyCheckAction(null, verificationFormData(check));

    expect(result.ok).toBe(false);
    expect(tx.gwgCheck.updateMany).not.toHaveBeenCalled();
    expect(tx.client.update).not.toHaveBeenCalled();
  });

  it('verifiziert vollständigen Snapshot und aktiviert erst nach atomarem Claim', async () => {
    const check = completeCheck();
    const tx = makeTx(check);
    tx.gwgOnboardingInvite.findMany.mockResolvedValue([{ id: 'invite-1' }]);
    m.isStaffAdmin.mockReturnValue(false);
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
      fn(tx),
    );

    const result = await verifyCheckAction(null, verificationFormData(check));

    expect(result).toEqual({ ok: true });
    expect(m.evidenceRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'gwg.check.verify',
        after: expect.objectContaining({
          reviewSnapshotVersion: 3,
          reviewSnapshotHash: gwgProfessionalReviewSnapshotHash(check),
        }),
      }),
    );
    expect(tx.gwgCheck.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: CHECK_ID, clientId: CLIENT_ID, status: 'IN_REVIEW' },
        data: expect.objectContaining({
          status: 'VERIFIED',
          verifiedBy: 'staff-1',
          reviewSubmittedBy: 'staff-1',
        }),
      }),
    );
    expect(tx.client.update).toHaveBeenCalledWith({
      where: { id: CLIENT_ID },
      data: { allowActive: true },
    });
    expect(tx.notification.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        readAt: null,
        OR: [
          { resourceType: 'gwg_check', resourceId: CHECK_ID },
          { resourceType: 'gwg_onboarding_invite', resourceId: 'invite-1' },
        ],
      },
      data: { readAt: expect.any(Date) },
    });
    expect(tx.clientResponsibility.findFirst).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        clientId: CLIENT_ID,
        staffId: 'staff-1',
        role: 'BERUFSTRAEGER',
        staff: { tenantId: 'tenant-1', active: true, isProfessional: true, roles: { some: {} } },
      },
      select: { id: true },
    });
    expect(m.isStaffAdmin).not.toHaveBeenCalled();
    expect(m.organizeGwgDocuments).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        tenantId: 'tenant-1',
        clientId: CLIENT_ID,
        documents: expect.arrayContaining([
          expect.objectContaining({
            documentId: 'doc-PERSONALAUSWEIS',
            personName: 'Erika Muster',
          }),
        ]),
      }),
    );
    expect(m.emitN8nEvent).toHaveBeenCalledOnce();
    expect(m.emitN8nEvent).toHaveBeenCalledWith(
      'gwg.verified',
      expect.objectContaining({
        tenantId: 'tenant-1',
        clientId: CLIENT_ID,
        gwgCheckId: CHECK_ID,
      }),
      { tenantId: 'tenant-1' },
    );
    // F-08: Begrüßungsmail im Freigabe-Commit als Versandauftrag, weiterhin
    // ohne eigenes n8n-Ereignis (gwg.verified kommt aus der Action).
    expect(m.enqueueClientContactsMailTx).toHaveBeenCalledWith(
      tx,
      {
        tenantId: 'tenant-1',
        clientId: CLIENT_ID,
        purpose: 'gwg-activated',
        resource: { type: 'gwg_check', id: CHECK_ID },
        staffHref: `/staff/clients/${CLIENT_ID}/gwg`,
      },
      expect.not.objectContaining({ n8nEvent: expect.anything() }),
    );
    expect(m.enqueueClientContactsMailTx.mock.invocationCallOrder[0]).toBeGreaterThan(
      tx.client.update.mock.invocationCallOrder[0]!,
    );
    expect(m.kickMailOutboxDelivery).toHaveBeenCalledOnce();
    expect(tx.gwgCheck.count).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        clientId: CLIENT_ID,
        id: { not: CHECK_ID },
        verifiedAt: { not: null },
      },
    });
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.gwgCheck.findFirst.mock.invocationCallOrder[0]!,
    );
  });

  it('GWG-SCREENING-001 sperrt neue Freigabe bei aktiviertem Screening ohne aktuelle Quelle', async () => {
    const check = completeCheck();
    const tx = makeTx(check);
    tx.tenantSetting.findUnique.mockResolvedValue({ value: { sanctionsScreening: true } });
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
      fn(tx),
    );
    const result = await verifyCheckAction(null, verificationFormData(check));
    expect(result).toEqual({ ok: false, error: expect.stringContaining('GwG-Freigabe gesperrt') });
    expect(tx.gwgCheck.updateMany).not.toHaveBeenCalled();
    expect(tx.client.update).not.toHaveBeenCalled();
    expect(m.evidenceRecord).not.toHaveBeenCalled();
  });

  it('versendet bei einer erneuten GwG-Freigabe keine zweite Willkommensmail', async () => {
    const check = completeCheck();
    const tx = makeTx(check);
    tx.gwgCheck.count.mockResolvedValue(1);
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
      fn(tx),
    );

    const result = await verifyCheckAction(null, verificationFormData(check));

    expect(result).toEqual({ ok: true });
    expect(tx.gwgCheck.updateMany).toHaveBeenCalledOnce();
    expect(tx.client.update).toHaveBeenCalledWith({
      where: { id: CLIENT_ID },
      data: { allowActive: true },
    });
    expect(m.enqueueClientContactsMailTx).not.toHaveBeenCalled();
    expect(m.kickMailOutboxDelivery).not.toHaveBeenCalled();
    expect(m.emitN8nEvent).toHaveBeenCalledWith(
      'gwg.verified',
      expect.objectContaining({ gwgCheckId: CHECK_ID }),
      { tenantId: 'tenant-1' },
    );
  });

  it('blockiert eine inaktive oder rollenlose Berufsträger-Zuordnung vor der Entscheidung', async () => {
    const check = completeCheck();
    const tx = makeTx(check);
    tx.clientResponsibility.findFirst.mockResolvedValue(null);
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
      fn(tx),
    );

    const result = await verifyCheckAction(null, verificationFormData(check));

    expect(result.ok).toBe(false);
    expect(result.error).toContain('zugeordnete Berufsträger');
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(3);
    expect(tx.gwgCheck.updateMany).not.toHaveBeenCalled();
    expect(tx.client.update).not.toHaveBeenCalled();
  });

  it('verifiziert den stale Review A nach einem neuen Invite-Snapshot B nicht mehr', async () => {
    const check = completeCheck();
    const tx = makeTx(check);
    tx.gwgCheck.findFirst
      .mockResolvedValueOnce(completeCheck())
      .mockResolvedValueOnce({ id: NEWER_CHECK_ID });
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
      fn(tx),
    );

    const result = await verifyCheckAction(null, verificationFormData(check));

    expect(result.ok).toBe(false);
    expect(result.error).toContain('neuere GwG-Prüfung');
    expect(tx.gwgCheck.updateMany).not.toHaveBeenCalled();
    expect(tx.client.update).not.toHaveBeenCalled();
  });
});

describe('rejectCheckAction – aktueller Snapshot', () => {
  it('schließt die Freigabe-Notification nach einer Ablehnung ebenfalls', async () => {
    const tx = makeTx(completeCheck());
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
      fn(tx),
    );
    const data = formData();
    data.set('reason', 'Unterlagen unzureichend');

    const result = await rejectCheckAction(null, data);

    expect(result).toEqual({ ok: true });
    expect(tx.notification.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        readAt: null,
        OR: [{ resourceType: 'gwg_check', resourceId: CHECK_ID }],
      },
      data: { readAt: expect.any(Date) },
    });
  });

  it('widerruft Portal-Sitzungen erst, wenn die Ablehnung wirklich gilt', async () => {
    const tx = makeTx(completeCheck());
    tx.clientContact.findMany.mockResolvedValue([{ id: 'contact-1' }]);
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
      fn(tx),
    );
    const data = formData();
    data.set('reason', 'Unterlagen unzureichend');

    // Der Widerruf liegt in Redis; ein Rollback nimmt ihn nicht zurück.
    tx.gwgCheck.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(rejectCheckAction(null, data)).resolves.toMatchObject({
      ok: false,
      errorCode: 'CONFLICT',
    });
    expect(m.revokeAllSessions).not.toHaveBeenCalled();

    await expect(rejectCheckAction(null, data)).resolves.toEqual({ ok: true });
    expect(m.revokeAllSessions).toHaveBeenCalledExactlyOnceWith('portal', 'contact-1');
  });

  it('lehnt den stale Review A nach einem neuen Invite-Snapshot B nicht mehr ab', async () => {
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(0),
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'locked-reviewer-row' }]),
      clientResponsibility: {
        findFirst: vi.fn().mockResolvedValue({ id: 'resp-1' }),
      },
      gwgCheck: {
        findFirst: vi.fn().mockResolvedValue({ id: NEWER_CHECK_ID }),
        updateMany: vi.fn(),
      },
      client: { updateMany: vi.fn() },
      clientContact: { findMany: vi.fn() },
      notification: { updateMany: vi.fn() },
    };
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
      fn(tx),
    );
    const data = formData();
    data.set('reason', 'Unterlagen unzureichend');

    const result = await rejectCheckAction(null, data);

    expect(result.ok).toBe(false);
    expect(result.error).toContain('neuere GwG-Prüfung');
    expect(tx.gwgCheck.updateMany).not.toHaveBeenCalled();
    expect(tx.client.updateMany).not.toHaveBeenCalled();
    expect(tx.notification.updateMany).not.toHaveBeenCalled();
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.gwgCheck.findFirst.mock.invocationCallOrder[0]!,
    );
  });
});
