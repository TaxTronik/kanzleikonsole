// Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001
// Fachkatalog: GWG-BENEFICIAL-OWNERS-001
// Fachkatalog: GWG-REPRESENTATIVE-AUTHORITY-001
// Fachkatalog: GWG-RISK-REVIEW-001
// Fachkatalog: GWG-ACTIVATION-GATE-001
// K-03: Die GwG-Services (Prelude withEditableGwgCheckTx, Ausweissätze,
// wirtschaftlich Berechtigte, Übergabe und Verifikation) laufen unverändert
// gegen echtes PostgreSQL mit der App-Rolle: RLS, GwG-Trigger, Lifecycle-
// Advisory-Lock und Status-CAS. Nur die Audit-Kette ist eine Attrappe; ihre
// Ereignisse werden aufgezeichnet und geprüft. Opt-in (GWG_SERVICES_DB_TEST=1)
// wie die übrigen Web-DB-Tests.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '@taxtronik/db/prisma-adapter';
import type { TxClient } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';

const audit = vi.hoisted(() => ({ record: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/db/prisma-owner', () => ({ prismaOwner: {} }));
vi.mock('@/server/container', () => ({ evidenceService: { record: audit.record } }));

import { createVerifiedLegalEntityGwgFixture } from '../../../../../../packages/db/src/__tests__/gwg-test-fixture';
import { toActionError } from '@/server/actions/to-action-error';
import {
  addBeneficialOwnerRoleTx,
  removeBeneficialOwnerTx,
  updateBeneficialOwnerTx,
} from '../beneficial-owners';
import { saveRiskAnswersTx, startGwgCheckCycleTx } from '../check-cycle';
import { submitCheckForReviewTx, verifyCheckTx } from '../check-decisions';
import { withEditableGwgCheckTx } from '../editable-check';
import { updateIdentityDocumentSetTx } from '../identity-document-confirmation';
import {
  removeGwgEvidenceLinkTx,
  selectCurrentIdentityDocumentSetTx,
} from '../identity-document-links';
import { addIdentityDocumentSetTx, extendIdentityDocumentSetTx } from '../identity-document-sets';
import { NO_IDENTITY_PDF_PAGE_COUNTS } from '../identity-source';
import { storedPersonState } from './stored-person-state';
import { saveLegalEntityDetailsTx } from '../legal-entity';
import { addGwgPersonTx, updateGwgPersonGeneralTx } from '../persons';
import {
  gwgBeneficialOwnerRevision,
  gwgIdentityDocumentSetRevision,
  gwgLegalEntityRevision,
  gwgPersonGeneralRevision,
  gwgRiskRevision,
} from '../revisions';
import { requireGwgReverificationTx } from '../reverification';
import { gwgProfessionalReviewSnapshotHash } from '../review-snapshot';
import { DEFAULT_FACTORS } from '../risk-score';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';

// Echte Transaktionen auf einer geteilten Test-Instanz: großzügige Grenzen.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

// B-02: lokal per GWG_SERVICES_DB_TEST=1, im db-CI-Job per DB_TESTS=1 (Glob über alle
// *-db.test.ts). In CI scheitert die Suite ohne Opt-in, statt still übersprungen zu werden.
const enabled = process.env.GWG_SERVICES_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'GWG_SERVICES_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) {
  for (const name of ['DATABASE_URL', 'DATABASE_APP_URL']) {
    const url = new URL(process.env[name] ?? '');
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname.length < 2) {
      throw new Error(`GWG_SERVICES_DB_TEST requires a loopback PostgreSQL ${name}.`);
    }
  }
}

const NOT_EDITABLE = 'bereits abgeschlossen (verifiziert/abgelehnt/abgelaufen)';
const PARALLEL_CHANGE = 'Der Prüfstatus wurde parallel geändert';
const ID_CARD = {
  type: 'PERSONALAUSWEIS' as const,
  number: 'L01X00T47',
  issuedBy: 'Stadt Berlin',
  issueDate: '2024-01-15',
  expiryDate: '2034-01-14',
};

const IDENTITY_SET_REVISION_SELECT = {
  id: true,
  gwgCheckId: true,
  documentSetId: true,
  documentId: true,
  viewports: true,
  type: true,
  ownerName: true,
  number: true,
  issuedBy: true,
  issueDate: true,
  expiryDate: true,
  verifiedAt: true,
  naturalClientSubjectId: true,
  beneficialOwnerSubjectId: true,
  representativeSubjectId: true,
  identityAssignmentConfirmedAt: true,
  identityAssignmentConfirmedBy: true,
  supersededAt: true,
  supersededByDocumentSetId: true,
} as const;

(enabled ? describe : describe.skip)('GwG-Services gegen PostgreSQL (K-03)', () => {
  const owner = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_URL)),
  });
  const app = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_APP_URL)),
  });
  let tenantId = '';
  let staffId = '';
  let session: StaffSession;
  const actor = () => ({ tenantId, staffId, session });

  function inTx<T>(run: (tx: TxClient) => Promise<T>): Promise<T> {
    return app.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.current_tenant_id',${tenantId},true), set_config('app.current_actor_id',${staffId},true), set_config('app.current_actor_type','STAFF',true)`;
        return run(tx as unknown as TxClient);
      },
      { timeout: 20_000, maxWait: 10_000 },
    );
  }

  async function newClient(kind: 'NATPERS' | 'JURPERS', name: string): Promise<string> {
    return (await owner.client.create({ data: { tenantId, name, kind } })).id;
  }

  /** Erstprüfung über den Produktionsservice (INITIAL, DRAFT). */
  async function openCheck(clientId: string): Promise<string> {
    const { checkId } = await inTx((tx) =>
      startGwgCheckCycleTx(
        tx,
        { clientId, expectedLatestCheckId: '', changeScope: 'ROUTINE' },
        actor(),
      ),
    );
    return checkId;
  }

  /** Sauber gescannter GwG-Aktenbeleg (wie gwg-test-fixture). */
  async function evidenceDocument(clientId: string, title: string): Promise<string> {
    return owner.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_tenant_id',${tenantId},true), set_config('app.current_actor_id',${staffId},true), set_config('app.current_actor_type','STAFF',true)`;
      const document = await tx.document.create({
        data: {
          tenantId,
          clientId,
          title,
          classification: 'GWG_EVIDENCE',
          mimeType: 'image/jpeg',
        },
      });
      await tx.documentVersion.create({
        data: {
          documentId: document.id,
          versionNo: 1,
          storageBucket: 'gwg-test',
          storageKey: `gwg-test/${document.id}/v1`,
          sha256: Buffer.alloc(32, 0x7a),
          sizeBytes: 1n,
          immutable: false,
          scanStatus: 'CLEAN',
          scanCompletedAt: new Date(),
          createdById: staffId,
        },
      });
      return document.id;
    });
  }

  function identityRows(checkId: string) {
    return owner.gwgIdDocument.findMany({
      where: { gwgCheckId: checkId },
      select: IDENTITY_SET_REVISION_SELECT,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  /** Was eine jetzt geladene Seite an Ausweisen zeigt: Satz-ID → Stand. */
  async function gezeigt(checkId: string): Promise<Record<string, string>> {
    const aktive = (await identityRows(checkId)).filter(
      (row) => row.supersededAt === null && row.type === ID_CARD.type,
    );
    return Object.fromEntries(
      [...new Set(aktive.map((row) => row.documentSetId))].map((id) => [
        id,
        gwgIdentityDocumentSetRevision(aktive.filter((row) => row.documentSetId === id)),
      ]),
    );
  }

  async function addPersonalIdSet(
    input: { checkId: string; clientId: string; subjectKey: string; documentIds: string[] },
    replacementMode: 'none' | 'subject' = 'none',
  ) {
    const shownIdentitySets = await gezeigt(input.checkId);
    return inTx((tx) =>
      addIdentityDocumentSetTx(
        tx,
        {
          ...input,
          ...ID_CARD,
          replacementMode,
          replaceDocumentSetId: '',
          shownIdentitySets,
          viewports: [],
        },
        actor(),
        NO_IDENTITY_PDF_PAGE_COUNTS,
      ),
    );
  }

  /** Meldung, mit der die Seite den aktuellen Stand nachlädt. */
  async function konflikt(vorgang: Promise<unknown>): Promise<string> {
    const ergebnis = await vorgang.then(
      () => null,
      (error: unknown) => toActionError(error),
    );
    expect(ergebnis).toMatchObject({ ok: false, errorCode: 'CONFLICT' });
    return ergebnis!.error;
  }

  async function confirmPersonalIdSet(input: {
    checkId: string;
    clientId: string;
    subjectKey: string;
    documentSetId: string;
    /** Angezeigter Stand der Person; ohne Angabe der gespeicherte. */
    expectedPersonState?: string;
  }) {
    const active = (await identityRows(input.checkId)).filter(
      (row) => row.documentSetId === input.documentSetId && row.supersededAt === null,
    );
    const expectedPersonState =
      input.expectedPersonState ??
      (await storedPersonState(owner, input.checkId, input.subjectKey));
    return inTx((tx) =>
      updateIdentityDocumentSetTx(
        tx,
        {
          ...input,
          ...ID_CARD,
          intent: 'confirm',
          expectedRevision: gwgIdentityDocumentSetRevision(active),
          expectedPersonState,
        },
        actor(),
        NO_IDENTITY_PDF_PAGE_COUNTS,
      ),
    );
  }

  /** Derselbe Snapshot wie in verifyCheckTx (Hash des angezeigten Prüfstands). */
  async function reviewSnapshotHash(checkId: string): Promise<string> {
    const check = await owner.gwgCheck.findUniqueOrThrow({
      where: { id: checkId },
      include: {
        client: {
          select: {
            id: true,
            kind: true,
            name: true,
            street: true,
            postalCode: true,
            city: true,
            countryIso: true,
          },
        },
        beneficialOwners: true,
        representatives: { orderBy: [{ position: 'asc' }, { id: 'asc' }] },
        idDocuments: {
          include: {
            document: {
              select: {
                id: true,
                clientId: true,
                classification: true,
                deletedAt: true,
                gwgDestructionRequestedAt: true,
                gwgDestroyedAt: true,
                versions: {
                  orderBy: { versionNo: 'desc' },
                  take: 1,
                  select: { scanStatus: true, scanCompletedAt: true },
                },
              },
            },
          },
        },
      },
    });
    return gwgProfessionalReviewSnapshotHash(check);
  }

  beforeAll(async () => {
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({
        data: { slug: `gwg-services-db-${suffix}`, name: 'Synthetic GwG service tenant' },
      })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${suffix}@example.test`,
          fullName: 'Synthetic professional',
          passwordHash: 'x',
          isProfessional: true,
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    session = {
      user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] },
    } as unknown as StaffSession;
  }, 60_000);

  beforeEach(() => {
    audit.record.mockReset();
    audit.record.mockResolvedValue(undefined);
  });

  afterAll(async () => {
    try {
      if (tenantId) await owner.tenant.delete({ where: { id: tenantId } });
    } finally {
      await Promise.all([owner.$disconnect(), app.$disconnect()]);
    }
  });

  describe('Prelude withEditableGwgCheckTx', () => {
    it('weist Änderungen an einer abgeschlossenen Prüfung ohne Schreibzugriff ab (§ 8 GwG)', async () => {
      const clientId = await newClient('JURPERS', 'Verifiziert GmbH');
      const verified = await createVerifiedLegalEntityGwgFixture(owner as never, {
        tenantId,
        clientId,
        verifiedBy: staffId,
      });
      const ownersBefore = await owner.gwgBeneficialOwner.count({
        where: { gwgCheckId: verified.id },
      });

      await anwendungAbgewiesen(
        inTx((tx) =>
          addGwgPersonTx(
            tx,
            {
              checkId: verified.id,
              clientId,
              fullName: 'Nachzügler',
              isBeneficialOwner: true,
              isRepresentative: false,
              birthDate: '1980-01-02',
              birthPlace: 'Berlin',
              residence: 'Musterstraße 1, 10115 Berlin',
              nationality: 'deutsch',
              isPep: false,
            },
            actor(),
          ),
        ),
        NOT_EDITABLE,
      );
      await anwendungAbgewiesen(
        inTx((tx) =>
          saveRiskAnswersTx(
            tx,
            {
              checkId: verified.id,
              clientId,
              answers: Object.fromEntries(DEFAULT_FACTORS.map((factor) => [factor.key, 0])),
              expectedRevision: gwgRiskRevision(verified),
            },
            actor(),
          ),
        ),
        NOT_EDITABLE,
      );

      const after = await owner.gwgCheck.findUniqueOrThrow({ where: { id: verified.id } });
      expect(after.status).toBe('VERIFIED');
      expect(after.riskScore).toBe(verified.riskScore);
      expect(await owner.gwgBeneficialOwner.count({ where: { gwgCheckId: verified.id } })).toBe(
        ownersBefore,
      );
      expect(audit.record).not.toHaveBeenCalled();
    });

    it('bindet die Prüfung an den autorisierten Mandanten', async () => {
      const clientId = await newClient('JURPERS', 'Bindung GmbH');
      const otherClientId = await newClient('JURPERS', 'Fremd GmbH');
      const checkId = await openCheck(clientId);
      const operation = vi.fn();

      await anwendungAbgewiesen(
        inTx((tx) =>
          withEditableGwgCheckTx(
            tx,
            actor(),
            {
              clientId: otherClientId,
              checkId,
              shownClientKind: undefined,
              select: { status: true },
            },
            operation,
          ),
        ),
        'GwG-Check nicht gefunden.',
      );
      expect(operation).not.toHaveBeenCalled();
    });

    it('serialisiert konkurrierende Bearbeitungen desselben Mandanten am Lifecycle-Lock', async () => {
      const clientId = await newClient('JURPERS', 'Lock GmbH');
      const checkId = await openCheck(clientId);
      await owner.gwgCheck.update({
        where: { id: checkId },
        data: { status: 'IN_REVIEW', reviewSubmittedAt: new Date(), reviewSubmittedBy: staffId },
      });
      const order: string[] = [];
      let releaseFirst!: () => void;
      const firstMayCommit = new Promise<void>((resolve) => (releaseFirst = resolve));
      let firstClaimed!: () => void;
      const firstHoldsLock = new Promise<void>((resolve) => (firstClaimed = resolve));

      const first = inTx((tx) =>
        withEditableGwgCheckTx(
          tx,
          actor(),
          { clientId, checkId, shownClientKind: undefined, select: { status: true } },
          async (check, mutation) => {
            order.push(`first:${check.status}`);
            await mutation.claim();
            firstClaimed();
            await firstMayCommit;
          },
        ),
      );
      await firstHoldsLock;
      const second = inTx((tx) =>
        withEditableGwgCheckTx(
          tx,
          actor(),
          { clientId, checkId, shownClientKind: undefined, select: { status: true } },
          async (check) => {
            order.push(`second:${check.status}`);
          },
        ),
      );

      // Die zweite Transaktion wartet am Advisory-Lock, bevor sie den Snapshot liest.
      await expect
        .poll(
          async () =>
            (
              await owner.$queryRaw<Array<{ waiting: number }>>`
                SELECT count(*)::int AS waiting
                  FROM pg_locks
                 WHERE locktype = 'advisory'
                   AND NOT granted
                   AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
              `
            )[0]!.waiting,
          { timeout: 5_000 },
        )
        .toBe(1);
      expect(order).toEqual(['first:IN_REVIEW']);

      releaseFirst();
      await Promise.all([first, second]);
      // Erst nach dem Commit liest die zweite Operation den zurückgesetzten Status.
      expect(order).toEqual(['first:IN_REVIEW', 'second:DRAFT']);
      const after = await owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } });
      expect(after).toMatchObject({ status: 'DRAFT', reviewSubmittedAt: null });
    });

    it('verwirft Claim und No-op-CAS nach einem parallelen Statuswechsel', async () => {
      const clientId = await newClient('JURPERS', 'CAS GmbH');
      const checkId = await openCheck(clientId);
      const operation = (step: 'claim' | 'confirmUnchanged') =>
        inTx((tx) =>
          withEditableGwgCheckTx(
            tx,
            actor(),
            { clientId, checkId, shownClientKind: undefined, select: { status: true } },
            async (check, mutation) => {
              expect(check.status).toBe('DRAFT');
              // Ein Schreiber außerhalb dieses Locks ändert den Status zwischen
              // Laden und Claim (der Lock schützt nur kooperierende Pfade).
              await owner.gwgCheck.update({
                where: { id: checkId },
                data: {
                  status: 'IN_REVIEW',
                  reviewSubmittedAt: new Date(),
                  reviewSubmittedBy: staffId,
                },
              });
              if (step === 'claim') await mutation.claim({ invalidateRisk: true });
              else await mutation.confirmUnchanged();
            },
          ),
        );

      await anwendungAbgewiesen(operation('claim'), PARALLEL_CHANGE);
      // Der Claim hat die parallele Übergabe nicht zurückgesetzt.
      expect(await owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } })).toMatchObject({
        status: 'IN_REVIEW',
        reviewSubmittedBy: staffId,
      });

      await owner.gwgCheck.update({
        where: { id: checkId },
        data: { status: 'DRAFT', reviewSubmittedAt: null, reviewSubmittedBy: null },
      });
      await anwendungAbgewiesen(operation('confirmUnchanged'), PARALLEL_CHANGE);
    });
  });

  it('GWG-IDENTIFICATION-EVIDENCE-001: legt einen unbestätigten Ausweissatz an und ersetzt ihn atomar', async () => {
    const clientId = await newClient('NATPERS', 'Max Mustermann');
    const checkId = await openCheck(clientId);
    const firstDocumentId = await evidenceDocument(clientId, 'Personalausweis alt');
    const secondDocumentId = await evidenceDocument(clientId, 'Personalausweis neu');
    const subjectKey = `client:${clientId}`;

    expect(
      await addPersonalIdSet({ checkId, clientId, subjectKey, documentIds: [firstDocumentId] }),
    ).toBeUndefined();
    const [first] = await identityRows(checkId);
    expect(first).toMatchObject({
      documentId: firstDocumentId,
      type: 'PERSONALAUSWEIS',
      ownerName: 'Max Mustermann',
      number: ID_CARD.number,
      naturalClientSubjectId: clientId,
      verifiedAt: null,
      identityAssignmentConfirmedAt: null,
      supersededAt: null,
    });
    expect(audit.record).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'gwg.id_document.add',
        resourceType: 'gwg_id_document',
        resourceId: first!.id,
        before: undefined,
        after: expect.objectContaining({ replacementMode: 'none', documentIds: [firstDocumentId] }),
      }),
    );
    const folder = await owner.document.findUniqueOrThrow({
      where: { id: firstDocumentId },
      select: { folder: { select: { name: true, parent: { select: { name: true } } } } },
    });
    expect(folder.folder).toMatchObject({ name: 'Max Mustermann', parent: { name: 'GwG' } });

    expect(
      await addPersonalIdSet(
        { checkId, clientId, subjectKey, documentIds: [secondDocumentId] },
        'subject',
      ),
    ).toEqual({ reviewReset: false });
    const rows = await identityRows(checkId);
    const replacement = rows.find((row) => row.documentId === secondDocumentId)!;
    expect(rows.find((row) => row.id === first!.id)).toMatchObject({
      supersededByDocumentSetId: replacement.documentSetId,
    });
    expect(rows.find((row) => row.id === first!.id)!.supersededAt).not.toBeNull();
    expect(replacement.supersededAt).toBeNull();
    expect(audit.record).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'gwg.id_document.replace',
        before: { replacedDocuments: [expect.objectContaining({ id: first!.id })] },
        after: expect.objectContaining({ replacementMode: 'subject' }),
      }),
    );
    // Der Originalbeleg bleibt in der Mandantenakte.
    expect(await owner.document.count({ where: { id: firstDocumentId, deletedAt: null } })).toBe(1);
  });

  it('GWG-BENEFICIAL-OWNERS-001: korrigiert einen Berechtigten samt Doppelrolle und entbestätigt dessen Ausweis', async () => {
    const clientId = await newClient('JURPERS', 'Doppelrolle GmbH');
    const checkId = await openCheck(clientId);
    await inTx((tx) =>
      addGwgPersonTx(
        tx,
        {
          checkId,
          clientId,
          fullName: 'Erika Muster',
          isBeneficialOwner: true,
          isRepresentative: true,
          birthDate: '1980-01-02',
          birthPlace: 'Berlin',
          residence: 'Musterstraße 1, 10115 Berlin',
          nationality: 'deutsch',
          ownershipPct: 60,
          isPep: false,
        },
        actor(),
      ),
    );
    const storedOwner = await owner.gwgBeneficialOwner.findFirstOrThrow({
      where: { gwgCheckId: checkId },
    });
    const representative = await owner.gwgRepresentative.findFirstOrThrow({
      where: { gwgCheckId: checkId },
    });
    expect(representative.linkedBeneficialOwnerId).toBe(storedOwner.id);

    const documentId = await evidenceDocument(clientId, 'Ausweis Erika Muster');
    const subjectKey = `representative:${representative.id}`;
    await addPersonalIdSet({ checkId, clientId, subjectKey, documentIds: [documentId] });
    const [identity] = await identityRows(checkId);
    expect(
      await confirmPersonalIdSet({
        checkId,
        clientId,
        subjectKey,
        documentSetId: identity!.documentSetId,
      }),
    ).toMatchObject({ verified: true, reviewReset: false });
    const identityBefore = await identityRows(checkId);
    expect(identityBefore[0]!.verifiedAt).not.toBeNull();

    const stale = gwgBeneficialOwnerRevision(storedOwner);
    const correction = {
      ownerId: storedOwner.id,
      checkId,
      clientId,
      fullName: 'Erika Muster-Neu',
      birthDate: '1980-01-02',
      birthPlace: 'Berlin',
      residence: 'Musterstraße 1, 10115 Berlin',
      nationality: 'deutsch',
      ownershipPct: 60,
      isPep: false,
      expectedRevision: stale,
    };
    audit.record.mockClear();
    const result = await inTx((tx) => updateBeneficialOwnerTx(tx, correction, actor()));

    const identityAfter = await identityRows(checkId);
    // Beide wie die CAS-Prüfung beim Speichern, inklusive viewports; ohne sie wich
    // die gemeldete Revision ab, und das nächste Speichern scheiterte.
    expect(result).toEqual({
      reviewReset: false,
      riskInvalidated: true,
      invalidatedIdentitySets: [
        {
          documentSetId: identity!.documentSetId,
          previousRevision: gwgIdentityDocumentSetRevision(identityBefore),
          revision: gwgIdentityDocumentSetRevision(identityAfter),
        },
      ],
      revision: expect.any(String),
      saved: expect.objectContaining({ fullName: 'Erika Muster-Neu', ownershipPct: '60' }),
    });
    expect(identityAfter[0]).toMatchObject({
      verifiedAt: null,
      identityAssignmentConfirmedAt: null,
      identityAssignmentConfirmedBy: null,
    });
    const ownerAfter = await owner.gwgBeneficialOwner.findUniqueOrThrow({
      where: { id: storedOwner.id },
    });
    expect(ownerAfter.fullName).toBe('Erika Muster-Neu');
    expect(result.revision).toBe(gwgBeneficialOwnerRevision(ownerAfter));
    expect(
      (await owner.gwgRepresentative.findUniqueOrThrow({ where: { id: representative.id } }))
        .fullName,
    ).toBe('Erika Muster-Neu');
    expect(await owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } })).toMatchObject({
      status: 'DRAFT',
      representativeNames: ['Erika Muster-Neu'],
      riskScore: null,
      riskLevel: null,
    });
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'gwg.owner.update',
        resourceType: 'gwg_beneficial_owner',
        resourceId: storedOwner.id,
        before: expect.objectContaining({ fullName: 'Erika Muster', ownershipPct: '60' }),
        after: expect.objectContaining({
          fullName: 'Erika Muster-Neu',
          invalidatedIdentityDocuments: 1,
        }),
      }),
    );

    // Eine veraltete Revision überschreibt nichts.
    await anwendungAbgewiesen(
      inTx((tx) =>
        updateBeneficialOwnerTx(tx, { ...correction, fullName: 'Dritte Fassung' }, actor()),
      ),
      'Die Personendaten wurden zwischenzeitlich geändert.',
    );
    expect(
      (await owner.gwgBeneficialOwner.findUniqueOrThrow({ where: { id: storedOwner.id } }))
        .fullName,
    ).toBe('Erika Muster-Neu');
  });

  // Zusatz zur Vollprüfung 2026-12-21: Im offenen Entwurf bleiben die Vertretungen bei einem
  // Wechsel der Mandantenart stehen; die nächste Prüfung darf nicht an ihnen scheitern.
  it('GWG-REPRESENTATIVE-AUTHORITY-001: beginnt nach dem Wechsel zur natürlichen Person die nächste Prüfung', async () => {
    const clientId = await newClient('JURPERS', 'Max Beispiel GmbH');
    const checkId = await openCheck(clientId);
    await owner.gwgRepresentative.create({
      data: { gwgCheckId: checkId, fullName: 'Max Beispiel', position: 0 },
    });
    await owner.client.update({ where: { id: clientId }, data: { kind: 'NATPERS' } });
    await inTx((tx) => requireGwgReverificationTx(tx, { tenantId, clientId }));
    await owner.gwgCheck.update({ where: { id: checkId }, data: { status: 'REJECTED' } });

    const folge = await inTx((tx) =>
      startGwgCheckCycleTx(
        tx,
        { clientId, expectedLatestCheckId: checkId, changeScope: 'ROUTINE' },
        actor(),
      ),
    );
    const vertretungen = (gwgCheckId: string) =>
      owner.gwgRepresentative.count({ where: { gwgCheckId } });
    expect([await vertretungen(checkId), await vertretungen(folge.checkId)]).toEqual([1, 0]);
  });

  it('GWG-REPRESENTATIVE-AUTHORITY-001: bestätigt den Ausweis einer nachträglichen Doppelrolle', async () => {
    const clientId = await newClient('JURPERS', 'Nachträglich GmbH');
    const checkId = await openCheck(clientId);
    const person = await owner.gwgBeneficialOwner.create({
      data: { gwgCheckId: checkId, fullName: 'Anna Muster' },
    });
    const andere = await owner.gwgBeneficialOwner.create({
      data: { gwgCheckId: checkId, fullName: 'Anna Muster' },
    });
    const documentId = await evidenceDocument(clientId, 'Ausweis Anna Muster');
    await addPersonalIdSet({
      checkId,
      clientId,
      subjectKey: `owner:${person.id}`,
      documentIds: [documentId],
    });
    const [identity] = await identityRows(checkId);
    const documentSetId = identity!.documentSetId;
    const vertretung = (position: number, linkedBeneficialOwnerId: string) =>
      owner.gwgRepresentative.create({
        data: { gwgCheckId: checkId, fullName: 'Anna Muster', position, linkedBeneficialOwnerId },
      });
    const doppelrolle = await vertretung(0, person.id);
    const fremde = await vertretung(1, andere.id);

    // Gleicher Name, andere Person: Das wäre eine neue Zuordnung und erst zu speichern.
    await anwendungAbgewiesen(
      confirmPersonalIdSet({
        checkId,
        clientId,
        subjectKey: `representative:${fremde.id}`,
        documentSetId,
      }),
      'Bitte geänderte Angaben zuerst speichern',
    );
    const subjectKey = `representative:${doppelrolle.id}`;
    expect(
      await confirmPersonalIdSet({ checkId, clientId, subjectKey, documentSetId }),
    ).toMatchObject({ verified: true });
    const [confirmed] = await identityRows(checkId);
    expect(confirmed).toMatchObject({
      beneficialOwnerSubjectId: person.id,
      representativeSubjectId: null,
      identityAssignmentConfirmedBy: staffId,
    });
    expect(confirmed!.identityAssignmentConfirmedAt).not.toBeNull();
  });

  describe('GWG-REPRESENTATIVE-AUTHORITY-001 / GWG-IDENTIFICATION-EVIDENCE-001: Ausweis auf der Owner-ID einer Doppelrolle', () => {
    let ziel: { checkId: string; clientId: string };
    let ownerId: string;
    let repId: string;

    beforeEach(async () => {
      const clientId = await newClient('JURPERS', 'Doppelrolle GmbH');
      const checkId = await openCheck(clientId);
      ziel = { checkId, clientId };
      ownerId = (
        await owner.gwgBeneficialOwner.create({
          data: { gwgCheckId: checkId, fullName: 'Anna Muster' },
        })
      ).id;
      await ausweis(`owner:${ownerId}`);
      repId = (
        await owner.gwgRepresentative.create({
          data: {
            gwgCheckId: checkId,
            fullName: 'Anna Muster',
            position: 0,
            linkedBeneficialOwnerId: ownerId,
          },
        })
      ).id;
    });

    const aktive = async () =>
      (await identityRows(ziel.checkId)).filter((row) => row.supersededAt === null);

    async function ausweis(subjectKey: string, mode: 'none' | 'subject' = 'none'): Promise<string> {
      const documentId = await evidenceDocument(ziel.clientId, 'Ausweis Anna Muster');
      await addPersonalIdSet({ ...ziel, subjectKey, documentIds: [documentId] }, mode);
      return (await aktive()).find((row) => row.documentId === documentId)!.documentSetId;
    }

    it('eine Neuerfassung lässt ihn stehen, auch wenn ihre Seite ihn nicht zeigte', async () => {
      const vorher = await aktive();
      const documentId = await evidenceDocument(ziel.clientId, 'Zweiter Ausweis Anna Muster');
      const meldung = await konflikt(
        addPersonalIdSet({
          ...ziel,
          subjectKey: `representative:${repId}`,
          documentIds: [documentId],
        }),
      );
      expect(meldung).toContain('Für diese Person ist bereits ein Ausweis zugeordnet.');
      expect(meldung).toContain('Es wurde nichts gespeichert');
      expect(await identityRows(ziel.checkId)).toEqual(vorher);
    });

    it.each(['subject', 'set'] as const)(
      'ein ausdrücklicher Ersatz löst ihn ab (%s)',
      async (replacementMode) => {
        const [alt] = await aktive();
        const documentId = await evidenceDocument(ziel.clientId, 'Neuer Ausweis Anna Muster');
        const shownIdentitySets = await gezeigt(ziel.checkId);
        await inTx((tx) =>
          addIdentityDocumentSetTx(
            tx,
            {
              ...ziel,
              ...ID_CARD,
              subjectKey: `representative:${repId}`,
              documentIds: [documentId],
              replacementMode,
              replaceDocumentSetId: replacementMode === 'set' ? alt!.documentSetId : '',
              shownIdentitySets,
              viewports: [],
            },
            actor(),
            NO_IDENTITY_PDF_PAGE_COUNTS,
          ),
        );
        expect(await aktive()).toEqual([
          expect.objectContaining({ documentId, representativeSubjectId: repId }),
        ]);
      },
    );

    it('das Festlegen eines Satzes löst auch den auf der anderen ID ab', async () => {
      const [alt] = await aktive();
      // Älterer Doppelbestand: je ein aktiver Satz auf Owner- und Vertreter-ID.
      await owner.gwgRepresentative.update({
        where: { id: repId },
        data: { linkedBeneficialOwnerId: null },
      });
      const neu = await ausweis(`representative:${repId}`);
      await owner.gwgRepresentative.update({
        where: { id: repId },
        data: { linkedBeneficialOwnerId: ownerId },
      });
      expect(await aktive()).toHaveLength(2);
      const festlegen = (shownIdentitySets: Record<string, string>) =>
        inTx((tx) =>
          selectCurrentIdentityDocumentSetTx(
            tx,
            { ...ziel, documentSetId: neu, shownIdentitySets },
            actor(),
          ),
        );
      const alleSaetze = await gezeigt(ziel.checkId);
      // Eine Seite, die den anderen Satz nicht zeigte, löst ihn nicht ab.
      expect(await konflikt(festlegen({ [neu]: alleSaetze[neu]! }))).toContain(
        'Es wurde nichts gespeichert',
      );
      // Ebenso, wenn er sich seither geändert hat.
      await owner.gwgIdDocument.update({ where: { id: alt!.id }, data: { number: 'L09X00T99' } });
      await konflikt(festlegen(alleSaetze));
      expect(await aktive()).toHaveLength(2);
      await festlegen(await gezeigt(ziel.checkId));
      expect((await aktive()).map((row) => row.documentSetId)).toEqual([neu]);
      expect((await identityRows(ziel.checkId)).map((row) => row.documentSetId)).toContain(
        alt!.documentSetId,
      );
    });

    it('bleibt beim Speichern dort und nach dem Ende der Vertretung bestätigt', async () => {
      const [alt] = await aktive();
      const { documentSetId } = alt!;
      const subjectKey = `representative:${repId}`;
      const { saved, revision } = await inTx((tx) =>
        updateIdentityDocumentSetTx(
          tx,
          {
            ...ziel,
            ...ID_CARD,
            number: 'L01X00T48',
            subjectKey,
            documentSetId,
            intent: 'save',
            expectedRevision: gwgIdentityDocumentSetRevision([alt!]),
          },
          actor(),
          NO_IDENTITY_PDF_PAGE_COUNTS,
        ),
      );
      expect(saved).toMatchObject({ subjectKey, assignedKey: `owner:${ownerId}` });
      expect(await aktive()).toEqual([
        expect.objectContaining({
          beneficialOwnerSubjectId: ownerId,
          representativeSubjectId: null,
        }),
      ]);
      expect(revision).toBe(gwgIdentityDocumentSetRevision(await aktive()));

      await inTx(async (tx) =>
        updateIdentityDocumentSetTx(
          tx,
          {
            ...ziel,
            ...ID_CARD,
            number: 'L01X00T48',
            subjectKey,
            documentSetId,
            intent: 'confirm',
            expectedRevision: revision,
            expectedPersonState: await storedPersonState(owner, ziel.checkId, subjectKey),
          },
          actor(),
          NO_IDENTITY_PDF_PAGE_COUNTS,
        ),
      );
      const bestaetigt = await aktive();
      expect(bestaetigt[0]!.verifiedAt).not.toBeNull();

      const stored = await owner.gwgCheck.findUniqueOrThrow({
        where: { id: ziel.checkId },
        include: { representatives: true },
      });
      const ohneVertretung = await inTx((tx) =>
        saveLegalEntityDetailsTx(
          tx,
          {
            ...ziel,
            legalForm: '',
            registerNumber: '',
            registerAuthority: '',
            noRegisterEntry: false,
            ownershipStructureNotes: '',
            representatives: [],
            expectedRevision: gwgLegalEntityRevision(stored),
          },
          actor(),
        ),
      );
      expect(ohneVertretung.representatives).toEqual([]);
      expect(ohneVertretung.invalidatedIdentitySets ?? []).toEqual([]);
      expect(await aktive()).toEqual(bestaetigt);
    });
  });

  // Eine offene Seite zeigt den Ausweis noch unbestätigt oder einer anderen Person
  // zugeordnet. Früher verwarf jede dieser Aktionen die fremde Arbeit ohne Hinweis.
  describe('GWG-IDENTIFICATION-EVIDENCE-001: Aktionen gelten nur für den gezeigten Ausweisstand', () => {
    let ziel: { checkId: string; clientId: string };
    let annaId: string;
    let erikaId: string;
    let ausweisId: string;

    beforeEach(async () => {
      const clientId = await newClient('JURPERS', 'Offene Seite GmbH');
      ziel = { checkId: await openCheck(clientId), clientId };
      const person = async (fullName: string) =>
        (await owner.gwgBeneficialOwner.create({ data: { gwgCheckId: ziel.checkId, fullName } }))
          .id;
      annaId = await person('Anna Muster');
      erikaId = await person('Erika Beispiel');
      ausweisId = await erfasst(annaId);
    });

    async function erfasst(personId: string): Promise<string> {
      const documentId = await evidenceDocument(ziel.clientId, 'Ausweis');
      await addPersonalIdSet({
        ...ziel,
        subjectKey: `owner:${personId}`,
        documentIds: [documentId],
      });
      return (await identityRows(ziel.checkId)).find((row) => row.documentId === documentId)!
        .documentSetId;
    }
    const speichern = async (
      documentSetId: string,
      personId: string,
      intent: 'save' | 'confirm',
      number = ID_CARD.number,
    ) => {
      const subjectKey = `owner:${personId}`;
      const expectedRevision = (await gezeigt(ziel.checkId))[documentSetId]!;
      const expectedPersonState = await storedPersonState(owner, ziel.checkId, subjectKey);
      return inTx((tx) =>
        updateIdentityDocumentSetTx(
          tx,
          {
            ...ziel,
            ...ID_CARD,
            number,
            subjectKey,
            documentSetId,
            intent,
            expectedRevision,
            expectedPersonState,
          },
          actor(),
          NO_IDENTITY_PDF_PAGE_COUNTS,
        ),
      );
    };
    const zeile = async (documentSetId: string) =>
      (await identityRows(ziel.checkId)).find((row) => row.documentSetId === documentSetId)!;

    type Seite = Record<string, string>;
    const ersetzen = (modus: 'set' | 'subject') => async (shownIdentitySets: Seite) => {
      const documentId = await evidenceDocument(ziel.clientId, 'Neuer Ausweis Anna Muster');
      return inTx((tx) =>
        addIdentityDocumentSetTx(
          tx,
          {
            ...ziel,
            ...ID_CARD,
            subjectKey: `owner:${annaId}`,
            documentIds: [documentId],
            replacementMode: modus,
            replaceDocumentSetId: modus === 'set' ? ausweisId : '',
            shownIdentitySets,
            viewports: [],
          },
          actor(),
          NO_IDENTITY_PDF_PAGE_COUNTS,
        ),
      );
    };
    const ergaenzen = async (shownIdentitySets: Seite) => {
      const documentId = await evidenceDocument(ziel.clientId, 'Rückseite');
      return inTx((tx) =>
        extendIdentityDocumentSetTx(
          tx,
          { ...ziel, targetDocumentSetId: ausweisId, documentIds: [documentId], shownIdentitySets },
          actor(),
        ),
      );
    };
    const loesen = async (shownIdentitySets: Seite) => {
      const { id } = await zeile(ausweisId);
      return inTx((tx) =>
        removeGwgEvidenceLinkTx(tx, { ...ziel, gwgIdDocumentId: id, shownIdentitySets }, actor()),
      );
    };
    it.each([
      ['Ersetzen des Satzes', () => ersetzen('set')],
      ['Ersetzen aller Sätze der Person', () => ersetzen('subject')],
      ['Ergänzen einer Datei', () => ergaenzen],
      ['Entfernen der Zuordnung', () => loesen],
    ])('%s nach fremder Bestätigung', async (_fall, aktion) => {
      const seite = await gezeigt(ziel.checkId);
      await speichern(ausweisId, annaId, 'save', 'L09X00T99');
      await speichern(ausweisId, annaId, 'confirm', 'L09X00T99');
      const bestaetigt = await identityRows(ziel.checkId);
      expect(bestaetigt[0]!.verifiedAt).not.toBeNull();
      audit.record.mockClear();

      expect(await konflikt(aktion()(seite))).toMatch(
        /wurde geändert, seit die Seite ihn geladen hat\. Es wurde nichts gespeichert/,
      );
      expect(await identityRows(ziel.checkId)).toEqual(bestaetigt);
      expect(audit.record).not.toHaveBeenCalled();
      // Ohne Angabe des Browsers gilt der Satz ebenso als nicht gezeigt.
      await konflikt(aktion()({}));
      expect(await identityRows(ziel.checkId)).toEqual(bestaetigt);
    });

    it.each([
      ['Ergänzen einer Datei', () => ergaenzen],
      ['Entfernen der Zuordnung', () => loesen],
    ])('%s nach fremder Zuordnung zu einer anderen Person', async (_fall, aktion) => {
      const seite = await gezeigt(ziel.checkId);
      await speichern(ausweisId, erikaId, 'save');
      await speichern(ausweisId, erikaId, 'confirm');
      const bestaetigt = await identityRows(ziel.checkId);
      expect(bestaetigt[0]).toMatchObject({
        beneficialOwnerSubjectId: erikaId,
        verifiedAt: expect.any(Date),
      });
      await konflikt(aktion()(seite));
      expect(await identityRows(ziel.checkId)).toEqual(bestaetigt);
    });

    it('führt keinen inzwischen geänderten Quellsatz zusammen', async () => {
      const quelleId = await erfasst(erikaId);
      const seite = await gezeigt(ziel.checkId);
      await speichern(quelleId, erikaId, 'save', 'L09X00T99');
      const vorher = await identityRows(ziel.checkId);
      const { documentId } = await zeile(quelleId);
      const zusammenfuehren = (shownIdentitySets: Seite) =>
        inTx((tx) =>
          extendIdentityDocumentSetTx(
            tx,
            {
              ...ziel,
              targetDocumentSetId: ausweisId,
              documentIds: [documentId!],
              shownIdentitySets,
            },
            actor(),
          ),
        );
      await konflikt(zusammenfuehren(seite));
      expect(await identityRows(ziel.checkId)).toEqual(vorher);
      await zusammenfuehren(await gezeigt(ziel.checkId));
      expect(
        (await identityRows(ziel.checkId)).filter((row) => row.documentSetId === ausweisId),
      ).toHaveLength(2);
    });

    it('lädt nach, wenn der Satz inzwischen voll ist, und nennt sonst die Grenze', async () => {
      const seite = await gezeigt(ziel.checkId);
      await ergaenzen(seite);
      await konflikt(ergaenzen(seite));
      await anwendungAbgewiesen(
        ergaenzen(await gezeigt(ziel.checkId)),
        'Der zusammengeführte Ausweissatz hätte 3 Dateien. Zulässig sind höchstens zwei.',
      );
    });

    it('fremde Änderungen an unbeteiligten Ausweisen stören nicht', async () => {
      const andererId = await erfasst(erikaId);
      const seite = await gezeigt(ziel.checkId);
      await speichern(andererId, erikaId, 'confirm');
      await ergaenzen(seite);
      await ersetzen('set')(await gezeigt(ziel.checkId));
      expect((await zeile(andererId)).verifiedAt).not.toBeNull();
      expect((await zeile(ausweisId)).supersededAt).not.toBeNull();
    });
  });

  it('GWG-IDENTIFICATION-EVIDENCE-001: ersetzt nur den gezeigten Rechtsträgernachweis', async () => {
    const clientId = await newClient('JURPERS', 'Registerauszug GmbH');
    const checkId = await openCheck(clientId);
    const erfassen = async (ersetzt?: string[]) =>
      inTx(async (tx) =>
        addIdentityDocumentSetTx(
          tx,
          {
            checkId,
            clientId,
            type: 'HANDELSREGISTERAUSZUG',
            documentIds: [await evidenceDocument(clientId, 'Registerauszug')],
            replacementMode: ersetzt ? 'type' : 'none',
            replaceDocumentSetId: '',
            replacedDocumentIds: ersetzt,
            shownIdentitySets: {},
            viewports: [],
          },
          actor(),
          NO_IDENTITY_PDF_PAGE_COUNTS,
        ),
      );
    const aktiv = async () =>
      (await identityRows(checkId)).filter((row) => row.supersededAt === null).map((row) => row.id);

    await erfassen();
    const erster = await aktiv();
    expect(await konflikt(erfassen())).toContain('bereits ein Nachweis zugeordnet');
    expect(await aktiv()).toEqual(erster);

    await erfassen(erster);
    const zweiter = await aktiv();
    expect(zweiter).toHaveLength(1);
    expect(zweiter).not.toEqual(erster);
    // Die zweite Seite zeigte noch den ersten Auszug.
    expect(await konflikt(erfassen(erster))).toContain('zwischenzeitlich geändert');
    expect(await aktiv()).toEqual(zweiter);
  });

  // Fachkatalog: GWG-BENEFICIAL-OWNERS-001, GWG-REPRESENTATIVE-AUTHORITY-001,
  // GWG-IDENTIFICATION-EVIDENCE-001
  describe('Rollen einer Person mit bestätigtem Ausweis', () => {
    const PERSON = {
      fullName: 'Anna Muster',
      birthDate: new Date('1980-01-02T00:00:00.000Z'),
      birthPlace: 'Berlin',
      residence: 'Musterstraße 1, 10115 Berlin',
      nationality: 'deutsch',
      isPep: false,
    };
    let ziel: { checkId: string; clientId: string };

    beforeEach(async () => {
      const clientId = await newClient('JURPERS', 'Rollenwechsel GmbH');
      ziel = { checkId: await openCheck(clientId), clientId };
    });

    const berechtigt = async () =>
      (await owner.gwgBeneficialOwner.create({ data: { gwgCheckId: ziel.checkId, ...PERSON } })).id;
    const vertretung = async (linkedBeneficialOwnerId: string | null) =>
      (
        await owner.gwgRepresentative.create({
          data: { gwgCheckId: ziel.checkId, ...PERSON, position: 0, linkedBeneficialOwnerId },
        })
      ).id;
    const erfassterAusweis = async (subjectKey: string, dateien = 1) => {
      const documentIds: string[] = [];
      while (documentIds.length < dateien)
        documentIds.push(await evidenceDocument(ziel.clientId, 'Ausweis Anna Muster'));
      await addPersonalIdSet({ ...ziel, subjectKey, documentIds });
      return identityRows(ziel.checkId);
    };
    const bestaetigterAusweis = async (subjectKey: string, dateien = 1) => {
      const { documentSetId } = (await erfassterAusweis(subjectKey, dateien))[0]!;
      await confirmPersonalIdSet({ ...ziel, subjectKey, documentSetId });
      const rows = await identityRows(ziel.checkId);
      expect(rows.filter((row) => row.verifiedAt !== null)).toHaveLength(dateien);
      return rows;
    };
    const entfernen = async (ownerId: string) => {
      const stored = await owner.gwgBeneficialOwner.findUniqueOrThrow({ where: { id: ownerId } });
      return inTx((tx) =>
        removeBeneficialOwnerTx(
          tx,
          {
            ...ziel,
            ownerId,
            expectedRevision: gwgBeneficialOwnerRevision(stored),
          },
          actor(),
        ),
      );
    };
    const entwertet = (vorher: Awaited<ReturnType<typeof identityRows>>) => async () => {
      const nachher = await identityRows(ziel.checkId);
      expect(nachher).toEqual([
        expect.objectContaining({
          verifiedAt: null,
          identityAssignmentConfirmedAt: null,
          identityAssignmentConfirmedBy: null,
          supersededAt: null,
        }),
      ]);
      return {
        nachher: nachher[0]!,
        gemeldet: [
          {
            documentSetId: vorher[0]!.documentSetId,
            previousRevision: gwgIdentityDocumentSetRevision(vorher),
            revision: gwgIdentityDocumentSetRevision(nachher),
          },
        ],
      };
    };

    it('entwertet mit dem Ende der Berechtigung auch den Ausweis auf der Vertreter-ID und meldet ihn', async () => {
      const ownerId = await berechtigt();
      const repId = await vertretung(ownerId);
      const vorher = await bestaetigterAusweis(`representative:${repId}`);

      const ergebnis = await entfernen(ownerId);

      const { nachher, gemeldet } = await entwertet(vorher)();
      // Die Zuordnung zur weiter vertretungsberechtigten Person bleibt bestehen.
      expect(nachher.representativeSubjectId).toBe(repId);
      expect(ergebnis.invalidatedIdentitySets).toEqual(gemeldet);
      expect(audit.record).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({
          action: 'gwg.owner.remove',
          after: {
            removedFromCurrentSnapshot: true,
            invalidatedIdentityDocuments: 1,
            unlinkedRepresentativeRoles: 1,
          },
        }),
      );
      expect(
        await owner.gwgRepresentative.findUniqueOrThrow({ where: { id: repId } }),
      ).toMatchObject({ ...PERSON, linkedBeneficialOwnerId: null });
      // Neu bestätigen genügt.
      expect(
        await confirmPersonalIdSet({
          ...ziel,
          subjectKey: `representative:${repId}`,
          documentSetId: nachher.documentSetId!,
        }),
      ).toMatchObject({ verified: true });
    });

    it('löst mit dem Ende der Berechtigung die Zuordnung eines Ausweises auf der Owner-ID', async () => {
      const ownerId = await berechtigt();
      const vorher = await bestaetigterAusweis(`owner:${ownerId}`);

      const ergebnis = await entfernen(ownerId);

      const { nachher, gemeldet } = await entwertet(vorher)();
      expect(nachher).toMatchObject({
        beneficialOwnerSubjectId: null,
        representativeSubjectId: null,
      });
      expect(ergebnis.invalidatedIdentitySets).toEqual(gemeldet);
      expect(audit.record).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({
          after: expect.objectContaining({ invalidatedIdentityDocuments: 1 }),
        }),
      );
    });

    // Der Satzwächter verglich lange auch Zwischenstände: Zwei Änderungen an derselben Datei
    // in einer Transaktion lehnte er ab, sobald der Satz eine zweite Datei hatte.
    it.each([
      ['Owner-ID, bestätigt', 'owner', false, true],
      ['Owner-ID, unbestätigt', 'owner', false, false],
      ['Owner-ID einer Doppelrolle, bestätigt', 'owner', true, true],
      ['Vertreter-ID einer Doppelrolle, bestätigt', 'representative', true, true],
    ] as const)(
      'entfernt die Berechtigung bei Vorder- und Rückseite (%s)',
      async (_fall, rolle, doppelrolle, bestaetigt) => {
        const ownerId = await berechtigt();
        const ausweis = (subjectKey: string) =>
          (bestaetigt ? bestaetigterAusweis : erfassterAusweis)(subjectKey, 2);
        // Auf der Owner-ID liegt der Ausweis einer Doppelrolle, wenn er älter ist als sie.
        if (rolle === 'owner') await ausweis(`owner:${ownerId}`);
        const repId = doppelrolle ? await vertretung(ownerId) : null;
        if (rolle === 'representative') await ausweis(`representative:${repId}`);

        expect(await entfernen(ownerId)).toMatchObject({ removedOwnerId: ownerId });

        expect(
          (await identityRows(ziel.checkId)).map((row) => [
            row.verifiedAt,
            row.beneficialOwnerSubjectId,
            row.representativeSubjectId,
          ]),
        ).toEqual(Array(2).fill([null, null, rolle === 'representative' ? repId : null]));
        expect(audit.record).toHaveBeenLastCalledWith(
          expect.anything(),
          expect.objectContaining({
            after: expect.objectContaining({ invalidatedIdentityDocuments: bestaetigt ? 2 : 0 }),
          }),
        );
      },
    );

    it('protokolliert den Ausweis, den das Angleichen einer unveränderten Doppelrolle entwertet', async () => {
      const ownerId = await berechtigt();
      // Ältere Selbstauskünfte legten die verknüpfte Vertretung nur mit dem Namen an.
      const repId = (
        await owner.gwgRepresentative.create({
          data: {
            gwgCheckId: ziel.checkId,
            fullName: PERSON.fullName,
            position: 0,
            linkedBeneficialOwnerId: ownerId,
          },
        })
      ).id;
      await owner.gwgCheck.update({
        where: { id: ziel.checkId },
        data: { representativeNames: [PERSON.fullName] },
      });
      await bestaetigterAusweis(`representative:${repId}`, 2);
      const check = await owner.gwgCheck.findUniqueOrThrow({
        where: { id: ziel.checkId },
        include: { representatives: true },
      });

      const ergebnis = await inTx((tx) =>
        saveLegalEntityDetailsTx(
          tx,
          {
            ...ziel,
            legalForm: '',
            registerNumber: '',
            registerAuthority: '',
            noRegisterEntry: false,
            ownershipStructureNotes: '',
            representatives: [
              { id: repId, fullName: PERSON.fullName, linkedBeneficialOwnerId: ownerId },
              { fullName: 'Max Mustermann', isNew: true },
            ],
            expectedRevision: gwgLegalEntityRevision(check),
          },
          actor(),
        ),
      );

      expect(ergebnis.invalidatedIdentitySets).toHaveLength(1);
      expect(audit.record).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({
          after: expect.objectContaining({ invalidatedIdentityDocuments: 2 }),
        }),
      );
      expect(
        await owner.gwgRepresentative.findUniqueOrThrow({ where: { id: repId } }),
      ).toMatchObject(PERSON);
      const rows = await identityRows(ziel.checkId);
      expect(rows.map((row) => [row.verifiedAt, row.representativeSubjectId])).toEqual([
        [null, repId],
        [null, repId],
      ]);
    });

    it('meldet und protokolliert den Ausweis, den eine ergänzte Berechtigung entwertet', async () => {
      const repId = await vertretung(null);
      const vorher = await bestaetigterAusweis(`representative:${repId}`);

      const ergebnis = await inTx((tx) =>
        addBeneficialOwnerRoleTx(tx, { ...ziel, representativeId: repId }, actor()),
      );

      const { nachher, gemeldet } = await entwertet(vorher)();
      expect(nachher.representativeSubjectId).toBe(repId);
      expect(ergebnis.invalidatedIdentitySets).toEqual(gemeldet);
      expect(audit.record).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({
          action: 'gwg.person.roles.update',
          after: expect.objectContaining({ invalidatedIdentityDocuments: 1 }),
        }),
      );
    });

    const allgemein = (rollen: { ownerId?: string; representativeId?: string }) =>
      inTx((tx) =>
        updateGwgPersonGeneralTx(
          tx,
          {
            ...ziel,
            ...rollen,
            ...PERSON,
            birthDate: '1980-01-02',
            birthPlace: 'Hamburg',
            expectedRevision: gwgPersonGeneralRevision(PERSON),
          },
          actor(),
        ),
      );

    // Die Rollen einer Person können den Namen seit jeher verschieden geschrieben enthalten.
    it.each([
      ['Anna  Muster', 'Anna  Muster'],
      ['Anna\u00a0Muster', 'Anna\u00a0Muster'],
      ['Anna  Muster', 'Anna Muster'],
      ['Anna Muster', 'Anna\u00a0Muster'],
    ])(
      'behält bei einer anderen Änderung die gespeicherten Schreibweisen und den Ausweis (%j, %j)',
      async (gespeichert, vertreterName) => {
        const angaben = { ...PERSON, fullName: gespeichert };
        const daten = { gwgCheckId: ziel.checkId, ...angaben };
        const ownerId = (await owner.gwgBeneficialOwner.create({ data: daten })).id;
        const repId = (
          await owner.gwgRepresentative.create({
            data: {
              ...daten,
              fullName: vertreterName,
              position: 0,
              linkedBeneficialOwnerId: ownerId,
            },
          })
        ).id;
        await owner.gwgCheck.update({
          where: { id: ziel.checkId },
          data: { representativeNames: [vertreterName] },
        });
        const vorher = await bestaetigterAusweis(`representative:${repId}`);
        const rollen = async () => ({
          owner: await owner.gwgBeneficialOwner.findUniqueOrThrow({ where: { id: ownerId } }),
          vertretung: await owner.gwgRepresentative.findUniqueOrThrow({ where: { id: repId } }),
        });

        // Nur der PEP-Status; das Formular sendet den Namen vereinheitlicht mit.
        const allgemeinGespeichert = await inTx((tx) =>
          updateGwgPersonGeneralTx(
            tx,
            {
              ...ziel,
              ...PERSON,
              ownerId,
              representativeId: repId,
              birthDate: '1980-01-02',
              isPep: true,
              expectedRevision: gwgPersonGeneralRevision(angaben),
            },
            actor(),
          ),
        );
        expect(allgemeinGespeichert.saved).toMatchObject({ fullName: gespeichert, isPep: true });
        expect(allgemeinGespeichert.invalidatedIdentitySets ?? []).toEqual([]);

        // Nur der Anteil.
        const stand = (await rollen()).owner;
        const anteil = await inTx((tx) =>
          updateBeneficialOwnerTx(
            tx,
            {
              ...ziel,
              ownerId,
              fullName: PERSON.fullName,
              birthDate: '1980-01-02',
              birthPlace: PERSON.birthPlace,
              residence: PERSON.residence,
              nationality: PERSON.nationality,
              ownershipPct: 40,
              isPep: true,
              expectedRevision: gwgBeneficialOwnerRevision(stand),
            },
            actor(),
          ),
        );
        expect(anteil.invalidatedIdentitySets ?? []).toEqual([]);
        const nachher = await rollen();
        expect(nachher.owner).toMatchObject({ fullName: gespeichert, isPep: true });
        expect(nachher.owner.ownershipPct?.toString()).toBe('40');
        expect(nachher.vertretung).toMatchObject({ fullName: vertreterName, isPep: true });
        expect(anteil.revision).toBe(gwgBeneficialOwnerRevision(nachher.owner));
        expect(await identityRows(ziel.checkId)).toEqual(vorher);

        // Unveränderte Rollen speichern nimmt danach ebenfalls nichts zurück.
        const check = await owner.gwgCheck.findUniqueOrThrow({
          where: { id: ziel.checkId },
          include: { representatives: true },
        });
        expect(check.representativeNames).toEqual([vertreterName]);
        const rechtstraeger = await inTx((tx) =>
          saveLegalEntityDetailsTx(
            tx,
            {
              ...ziel,
              legalForm: check.legalForm ?? '',
              registerNumber: check.registerNumber ?? '',
              registerAuthority: check.registerAuthority ?? '',
              noRegisterEntry: check.noRegisterEntry,
              ownershipStructureNotes: check.ownershipStructureNotes ?? '',
              representatives: [
                {
                  id: repId,
                  fullName: PERSON.fullName,
                  linkedBeneficialOwnerId: ownerId,
                },
              ],
              expectedRevision: gwgLegalEntityRevision(check),
            },
            actor(),
          ),
        );
        expect(rechtstraeger.invalidatedIdentitySets ?? []).toEqual([]);
        expect(await rollen()).toEqual(nachher);
        expect(await identityRows(ziel.checkId)).toEqual(vorher);
      },
    );

    it('zählt einen nie bestätigten Ausweis nicht als entwertet', async () => {
      const ownerId = await berechtigt();
      const repId = await vertretung(ownerId);
      const vorher = await erfassterAusweis(`representative:${repId}`);

      const geaendert = await allgemein({ ownerId, representativeId: repId });
      expect(geaendert.invalidatedIdentitySets ?? []).toEqual([]);
      expect(audit.record).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({
          after: expect.objectContaining({ invalidatedIdentityDocuments: 0 }),
        }),
      );
      expect(await identityRows(ziel.checkId)).toEqual(vorher);
    });

    // GWG-REVERIFICATION-VALIDITY-001
    it.each([
      ['bestätigten', true, 2],
      ['nie bestätigten', false, 0],
    ])(
      'zählt bei einer Stammdatenänderung den zweiseitigen, %s Ausweis',
      async (_fall, bestaetigt, anzahl) => {
        const subjectKey = `owner:${await berechtigt()}`;
        await (bestaetigt ? bestaetigterAusweis : erfassterAusweis)(subjectKey, 2);
        const ergebnis = await inTx((tx) =>
          requireGwgReverificationTx(tx, { tenantId, clientId: ziel.clientId }),
        );
        expect(ergebnis).toMatchObject({
          reviewCheckId: ziel.checkId,
          invalidatedIdentityDocuments: anzahl,
        });
        expect(
          (await identityRows(ziel.checkId)).map((row) => [
            row.verifiedAt,
            row.beneficialOwnerSubjectId,
          ]),
        ).toEqual(Array(2).fill([null, null]));
      },
    );

    it.each([
      ['bestätigten', true, 1],
      ['nie bestätigten', false, 0],
    ])('löst mit dem Ende der Vertretung den %s Ausweis', async (_fall, bestaetigt, anzahl) => {
      const repId = await vertretung(null);
      const subjectKey = `representative:${repId}`;
      const vorher = await (bestaetigt ? bestaetigterAusweis : erfassterAusweis)(subjectKey);
      const check = await owner.gwgCheck.findUniqueOrThrow({
        where: { id: ziel.checkId },
        include: { representatives: true },
      });
      const ergebnis = await inTx((tx) =>
        saveLegalEntityDetailsTx(
          tx,
          {
            ...ziel,
            legalForm: '',
            registerNumber: '',
            registerAuthority: '',
            noRegisterEntry: false,
            ownershipStructureNotes: '',
            representatives: [],
            expectedRevision: gwgLegalEntityRevision(check),
          },
          actor(),
        ),
      );
      const { nachher, gemeldet } = await entwertet(vorher)();
      expect(nachher.representativeSubjectId).toBeNull();
      expect(ergebnis.invalidatedIdentitySets).toEqual(gemeldet);
      expect(audit.record).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({
          after: expect.objectContaining({ invalidatedIdentityDocuments: anzahl }),
        }),
      );
    });

    it('speichert einen unbestätigten Ausweis mit dem aktuellen Namen der Person', async () => {
      const ownerId = await berechtigt();
      const subjectKey = `owner:${ownerId}`;
      const [ausweis] = await erfassterAusweis(subjectKey);
      await owner.gwgBeneficialOwner.update({
        where: { id: ownerId },
        data: { fullName: 'Anna Beispiel' },
      });
      await inTx((tx) =>
        updateIdentityDocumentSetTx(
          tx,
          {
            ...ziel,
            ...ID_CARD,
            number: 'L01X00T48',
            subjectKey,
            documentSetId: ausweis!.documentSetId,
            intent: 'save',
            expectedRevision: gwgIdentityDocumentSetRevision([ausweis!]),
          },
          actor(),
          NO_IDENTITY_PDF_PAGE_COUNTS,
        ),
      );
      expect((await identityRows(ziel.checkId))[0]).toMatchObject({
        ownerName: 'Anna Beispiel',
        number: 'L01X00T48',
        verifiedAt: null,
      });
    });

    const geburtsorte = async () =>
      [
        ...(await owner.gwgBeneficialOwner.findMany({ where: { gwgCheckId: ziel.checkId } })),
        ...(await owner.gwgRepresentative.findMany({ where: { gwgCheckId: ziel.checkId } })),
      ].map((role) => role.birthPlace);

    it('speichert allgemeine Angaben nur für genau die gezeigten Rollen', async () => {
      const ownerId = await berechtigt();
      const repId = await vertretung(null);
      const nichts = 'Die Person oder ihre Rollen wurden zwischenzeitlich geändert.';

      // Die Seite zeigte eine Doppelrolle, die inzwischen aufgelöst ist.
      expect(await konflikt(allgemein({ ownerId, representativeId: repId }))).toContain(nichts);
      // Die Seite zeigte nur eine Rolle, die andere kam inzwischen hinzu.
      await owner.gwgRepresentative.update({
        where: { id: repId },
        data: { linkedBeneficialOwnerId: ownerId },
      });
      expect(await konflikt(allgemein({ ownerId }))).toContain(nichts);
      expect(await konflikt(allgemein({ representativeId: repId }))).toContain(nichts);
      expect(await geburtsorte()).toEqual(['Berlin', 'Berlin']);

      expect(await allgemein({ ownerId, representativeId: repId })).toMatchObject({
        saved: { birthPlace: 'Hamburg' },
      });
      expect(await geburtsorte()).toEqual(['Hamburg', 'Hamburg']);

      // Nur die Vertretung wurde inzwischen entfernt.
      await owner.gwgRepresentative.delete({ where: { id: repId } });
      expect(await konflikt(allgemein({ ownerId, representativeId: repId }))).toContain(nichts);
    });

    it('gleicht auseinandergelaufene Angaben einer Doppelrolle beim Speichern an', async () => {
      const ownerId = await berechtigt();
      const repId = await vertretung(ownerId);
      await owner.gwgRepresentative.update({
        where: { id: repId },
        data: { birthPlace: 'Köln', isPep: true },
      });
      await owner.gwgBeneficialOwner.update({
        where: { id: ownerId },
        data: { birthPlace: 'Hamburg' },
      });
      // Für die maßgebliche Rolle ist die Eingabe unverändert.
      const ergebnis = await inTx((tx) =>
        updateGwgPersonGeneralTx(
          tx,
          {
            ...ziel,
            ...PERSON,
            ownerId,
            representativeId: repId,
            birthDate: '1980-01-02',
            birthPlace: 'Hamburg',
            expectedRevision: gwgPersonGeneralRevision({ ...PERSON, birthPlace: 'Hamburg' }),
          },
          actor(),
        ),
      );
      expect(ergebnis).toMatchObject({ riskInvalidated: true });
      expect(await geburtsorte()).toEqual(['Hamburg', 'Hamburg']);
      expect(
        (await owner.gwgRepresentative.findUniqueOrThrow({ where: { id: repId } })).isPep,
      ).toBe(false);
    });
  });

  it.each([
    ['geschütztes Leerzeichen', 'Anna\u00a0Muster', 'Anna Muster'],
    ['zerlegter Umlaut', 'Anna Mu\u0308ller', 'Anna M\u00fcller'],
    ['mehrere Leerzeichen und Zeilentrenner', ' Anna  \u2028Muster ', 'Anna Muster'],
  ])(
    'GWG-IDENTIFICATION-EVIDENCE-001: bestätigt und behält den Ausweis bei kopiertem Namen (%s)',
    async (_fall, gespeichert, vereinheitlicht) => {
      const clientId = await newClient('JURPERS', 'Kopierter Name GmbH');
      const checkId = await openCheck(clientId);
      const person = await owner.gwgBeneficialOwner.create({
        data: { gwgCheckId: checkId, fullName: gespeichert },
      });
      const subjectKey = `owner:${person.id}`;
      const documentId = await evidenceDocument(clientId, 'Ausweis mit kopiertem Namen');
      await addPersonalIdSet({ checkId, clientId, subjectKey, documentIds: [documentId] });
      const { documentSetId } = (await identityRows(checkId))[0]!;
      expect(
        await confirmPersonalIdSet({ checkId, clientId, subjectKey, documentSetId }),
      ).toMatchObject({ verified: true });
      const bestaetigt = await identityRows(checkId);
      expect(bestaetigt[0]).toMatchObject({ ownerName: vereinheitlicht });

      // Unverändertes Speichern nimmt die Bestätigung nicht zurück.
      await inTx((tx) =>
        updateIdentityDocumentSetTx(
          tx,
          {
            checkId,
            clientId,
            ...ID_CARD,
            subjectKey,
            documentSetId: documentSetId!,
            intent: 'save',
            expectedRevision: gwgIdentityDocumentSetRevision(bestaetigt),
          },
          actor(),
          NO_IDENTITY_PDF_PAGE_COUNTS,
        ),
      );
      expect(await identityRows(checkId)).toEqual(bestaetigt);
    },
  );

  it('GWG-IDENTIFICATION-EVIDENCE-001: weist Speichern und Bestätigen eines abgelösten Satzes ab', async () => {
    const clientId = await newClient('NATPERS', 'Anna Muster');
    const checkId = await openCheck(clientId);
    const subjectKey = `client:${clientId}`;
    const erfassen = async (mode: 'none' | 'subject') =>
      addPersonalIdSet(
        {
          checkId,
          clientId,
          subjectKey,
          documentIds: [await evidenceDocument(clientId, 'Personalausweis')],
        },
        mode,
      );
    await erfassen('none');
    const [alt] = await identityRows(checkId);
    await erfassen('subject');
    const vorher = await identityRows(checkId);
    for (const intent of ['save', 'confirm'] as const) {
      const meldung = await konflikt(
        inTx(async (tx) =>
          updateIdentityDocumentSetTx(
            tx,
            {
              checkId,
              clientId,
              ...ID_CARD,
              number: 'L01X00T48',
              subjectKey,
              documentSetId: alt!.documentSetId!,
              intent,
              expectedRevision: gwgIdentityDocumentSetRevision([alt!]),
              expectedPersonState: await storedPersonState(owner, checkId, subjectKey),
            },
            actor(),
            NO_IDENTITY_PDF_PAGE_COUNTS,
          ),
        ),
      );
      expect(meldung).toContain('der aktuelle Stand wird nachgeladen');
    }
    expect(await identityRows(checkId)).toEqual(vorher);
  });

  it('GWG-IDENTIFICATION-EVIDENCE-001: bestätigt nicht gegen inzwischen geänderte Personenangaben', async () => {
    const clientId = await newClient('JURPERS', 'Umbenannt GmbH');
    const checkId = await openCheck(clientId);
    const person = await owner.gwgBeneficialOwner.create({
      data: { gwgCheckId: checkId, fullName: 'Anna Muster', birthPlace: 'Berlin' },
    });
    const subjectKey = `owner:${person.id}`;
    const documentId = await evidenceDocument(clientId, 'Ausweis Anna Muster');
    await addPersonalIdSet({ checkId, clientId, subjectKey, documentIds: [documentId] });
    const [identity] = await identityRows(checkId);
    const { documentSetId } = identity!;
    const gesehen = await storedPersonState(owner, checkId, subjectKey);
    // Der noch unbestätigte Satz ändert sich dadurch nicht, seine Revision also auch nicht.
    await owner.gwgBeneficialOwner.update({
      where: { id: person.id },
      data: { birthPlace: 'Hamburg' },
    });
    expect(await identityRows(checkId)).toEqual([identity]);

    const bestaetigen = (expectedPersonState?: string) =>
      confirmPersonalIdSet({ checkId, clientId, subjectKey, documentSetId, expectedPersonState });
    const abgewiesen = await bestaetigen(gesehen).then(
      () => null,
      (error: unknown) => toActionError(error),
    );
    expect(abgewiesen).toMatchObject({
      ok: false,
      errorCode: 'CONFLICT',
      error: expect.stringContaining('Es wurde nichts bestätigt'),
    });
    expect((await identityRows(checkId))[0]!.verifiedAt).toBeNull();
    expect(await bestaetigen()).toMatchObject({ verified: true });
  });

  it('GWG-RISK-REVIEW-001 / GWG-OCR-ASSIST-001: unverändertes Speichern nimmt nichts zurück', async () => {
    const clientId = await newClient('NATPERS', 'Anna Muster');
    const checkId = await openCheck(clientId);
    const documentId = await evidenceDocument(clientId, 'Personalausweis Anna Muster');
    const subjectKey = `client:${clientId}`;
    await addPersonalIdSet({ checkId, clientId, subjectKey, documentIds: [documentId] });
    const documentSetId = (await identityRows(checkId))[0]!.documentSetId;
    await confirmPersonalIdSet({ checkId, clientId, subjectKey, documentSetId });
    const answers = Object.fromEntries(DEFAULT_FACTORS.map((factor) => [factor.key, 0]));
    const pruefung = () => owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } });
    const risiko = async (neu: Record<string, number>) =>
      inTx(async (tx) =>
        saveRiskAnswersTx(
          tx,
          { checkId, clientId, answers: neu, expectedRevision: gwgRiskRevision(await pruefung()) },
          actor(),
        ),
      );
    const ausweis = async (number: string) => {
      const expectedRevision = gwgIdentityDocumentSetRevision(await identityRows(checkId));
      return inTx((tx) =>
        updateIdentityDocumentSetTx(
          tx,
          {
            checkId,
            clientId,
            subjectKey,
            documentSetId,
            ...ID_CARD,
            number,
            intent: 'save',
            expectedRevision,
          },
          actor(),
          NO_IDENTITY_PDF_PAGE_COUNTS,
        ),
      );
    };
    const einreichen = () =>
      owner.gwgCheck.update({
        where: { id: checkId },
        data: {
          status: 'IN_REVIEW',
          reviewSubmittedAt: new Date(),
          reviewSubmittedBy: staffId,
        },
      });
    await risiko(answers);
    await einreichen();
    const vorher = { pruefung: await pruefung(), ausweise: await identityRows(checkId) };
    audit.record.mockClear();

    expect(await risiko({ ...answers })).toMatchObject({ reviewReset: false });
    expect(await ausweis(ID_CARD.number)).toMatchObject({
      verified: false,
      unchanged: true,
      reviewReset: false,
    });
    expect({ pruefung: await pruefung(), ausweise: await identityRows(checkId) }).toEqual(vorher);
    expect(audit.record).not.toHaveBeenCalled();

    // Mit einer Änderung gelten Rücknahme und Entwertung wie bisher.
    expect(await ausweis('L01X00T48')).toMatchObject({ verified: false, reviewReset: true });
    expect((await identityRows(checkId))[0]).toMatchObject({
      number: 'L01X00T48',
      verifiedAt: null,
      identityAssignmentConfirmedAt: null,
    });
    await einreichen();
    expect(await risiko({ ...answers, cash_intensity: 2 })).toMatchObject({ reviewReset: true });
    expect((await pruefung()).status).toBe('DRAFT');
  });

  it('GWG-RISK-REVIEW-001 / GWG-ACTIVATION-GATE-001: übergibt und verifiziert einen vollständigen Snapshot', async () => {
    const clientId = await newClient('NATPERS', 'Mia Musterfrau');
    const checkId = await openCheck(clientId);
    const documentId = await evidenceDocument(clientId, 'Personalausweis Mia');
    const subjectKey = `client:${clientId}`;
    await addPersonalIdSet({ checkId, clientId, subjectKey, documentIds: [documentId] });
    const [identity] = await identityRows(checkId);
    await confirmPersonalIdSet({
      checkId,
      clientId,
      subjectKey,
      documentSetId: identity!.documentSetId,
    });
    const riskBefore = await owner.gwgCheck.findUniqueOrThrow({
      where: { id: checkId },
      select: { riskAnswers: true, riskScore: true, riskLevel: true },
    });
    expect(
      await inTx((tx) =>
        saveRiskAnswersTx(
          tx,
          {
            checkId,
            clientId,
            answers: Object.fromEntries(DEFAULT_FACTORS.map((factor) => [factor.key, 0])),
            expectedRevision: gwgRiskRevision(riskBefore),
          },
          actor(),
        ),
      ),
    ).toMatchObject({ reviewReset: false });

    // Ablehnung: ohne zugeordneten Berufsträger keine Übergabe.
    await anwendungAbgewiesen(
      inTx((tx) => submitCheckForReviewTx(tx, { checkId, clientId }, actor())),
      'Bitte zuerst einen verantwortlichen Berufsträger',
    );
    expect((await owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } })).status).toBe(
      'DRAFT',
    );

    // ACCESS-NOTIFICATION-RECIPIENT-001: Die Übergabe erreicht auch andere
    // zuständige Berufsträger; deren Hinweis bleibt für die einreichende Person
    // unlesbar und wird mit der Entscheidung trotzdem geschlossen.
    const { id: colleagueId } = await owner.staffUser.create({
      data: {
        tenantId,
        email: `kollegium-${randomUUID()}@example.test`,
        fullName: 'Max Beispiel',
        passwordHash: 'x',
        isProfessional: true,
        roles: { create: { role: 'EMPLOYEE' } },
      },
    });
    await owner.clientResponsibility.createMany({
      data: [staffId, colleagueId].map((responsibleId) => ({
        tenantId,
        clientId,
        staffId: responsibleId,
        role: 'BERUFSTRAEGER' as const,
      })),
    });
    audit.record.mockClear();
    await inTx((tx) => submitCheckForReviewTx(tx, { checkId, clientId }, actor()));
    expect(await owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } })).toMatchObject({
      status: 'IN_REVIEW',
      reviewSubmittedBy: staffId,
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'gwg.check.submit_for_review',
        after: expect.objectContaining({
          reviewerIds: expect.toSatisfy(
            (ids: string[]) =>
              ids.length === 2 && ids.includes(staffId) && ids.includes(colleagueId),
          ),
        }),
      }),
    );
    const openHandoffs = {
      where: {
        tenantId,
        kind: 'GWG_ONBOARDING_SUBMITTED' as const,
        resourceId: checkId,
        readAt: null,
      },
      select: { staffId: true },
    };
    expect(
      new Set((await owner.notification.findMany(openHandoffs)).map((row) => row.staffId)),
    ).toEqual(new Set([staffId, colleagueId]));
    expect(await inTx((tx) => tx.notification.findMany(openHandoffs))).toEqual([{ staffId }]);

    // Ablehnung: ein nicht mehr angezeigter Snapshot wird nicht verifiziert.
    await anwendungAbgewiesen(
      inTx((tx) =>
        verifyCheckTx(tx, { checkId, clientId, reviewSnapshotHash: '0'.repeat(64) }, actor()),
      ),
      'Der angezeigte GwG-Snapshot ist nicht mehr aktuell.',
    );
    expect((await owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } })).status).toBe(
      'IN_REVIEW',
    );

    const hash = await reviewSnapshotHash(checkId);
    audit.record.mockClear();
    const startedAt = Date.now();
    const verified = await inTx((tx) =>
      verifyCheckTx(tx, { checkId, clientId, reviewSnapshotHash: hash }, actor()),
    );

    expect(verified.sendActivationWelcome).toBe(true);
    const check = await owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } });
    expect(check).toMatchObject({ status: 'VERIFIED', verifiedBy: staffId, riskLevel: 'LOW' });
    expect(check.validUntil!.toISOString()).toBe(verified.validUntil);
    const threeYears = 3 * 365 * 24 * 60 * 60 * 1000;
    expect(check.validUntil!.getTime()).toBeGreaterThanOrEqual(startedAt + threeYears);
    expect(check.validUntil!.getTime()).toBeLessThanOrEqual(Date.now() + threeYears);
    expect((await owner.client.findUniqueOrThrow({ where: { id: clientId } })).allowActive).toBe(
      true,
    );
    expect(
      await owner.mailOutbox.count({
        where: { tenantId, clientId, purpose: 'gwg-activated', resourceId: checkId },
      }),
    ).toBe(1);
    expect(
      await owner.notification.count({
        where: { tenantId, kind: 'GWG_ONBOARDING_SUBMITTED', resourceId: checkId, readAt: null },
      }),
    ).toBe(0);
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'gwg.check.verify',
        resourceId: checkId,
        after: expect.objectContaining({
          riskLevel: 'LOW',
          reviewSnapshotHash: hash,
          reviewSnapshotVersion: 3,
          professionalAttestation: true,
          reviewSubmittedBy: staffId,
        }),
      }),
    );
  });
});
