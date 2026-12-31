// Fachkatalog: MANDATE-STRUCTURE-001
// Fachkatalog: WORKFLOW-DEPENDENCY-001
// Fachkatalog: CLIENT-OFFBOARDING-001
// Fachkatalog: VDB-PREPARATION-001
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import type { TxClient } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';
const mocks = vi.hoisted(() => ({ access: vi.fn(), audit: vi.fn(), admin: vi.fn() }));
vi.mock('@/server/auth/rbac', () => ({
  assertClientAccessTx: mocks.access,
  accessibleClientsWhereFor: vi.fn(),
  ActionError: class extends Error {},
  ForbiddenError: class extends Error {},
  isStaffAdmin: mocks.admin,
}));
vi.mock('@/server/container', () => ({ evidenceService: { record: mocks.audit } }));
import { loadStructureTx, saveStructureTx, changeDependencyTx } from '../service';
import { structureHash } from '../model';
import { recordVdbStateTx } from '../vdb';
import {
  offboardingSourceTx,
  prepareOffboardingTx,
  finishOffboardingTx,
  handoverPreparationHash,
} from '../offboarding';
const a = '11111111-1111-4111-8111-111111111111',
  b = '22222222-2222-4222-8222-222222222222';
const session = { user: { tenantId: 'tenant', staffId: 'staff' } } as StaffSession;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.access.mockResolvedValue(undefined);
  mocks.admin.mockReturnValue(true);
});
/** Antwort von `app.mandate_structure_accessible`. */
const zugaenglich = (accessible = true) => vi.fn().mockResolvedValue([{ accessible }]);
describe('MANDATE-STRUCTURE-001 authorization and stale writes', () => {
  it('does not return the saved labels when either linked mandate becomes inaccessible', async () => {
    mocks.access.mockImplementation(async (_tx, _session, id) => {
      if (id === b) throw new Error('denied');
    });
    const tx = {
      $queryRaw: zugaenglich(),
      client: { findFirst: vi.fn().mockResolvedValue({ id: a }) },
      mandateStructureVersion: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ nodes: [{ linkedClientId: b, label: 'Confidential' }], edges: [] }),
      },
    } as unknown as TxClient;
    await expect(loadStructureTx(tx, session, a)).rejects.toThrow('denied');
  });
  it('names missing access instead of a changed hash when the database hides a node', async () => {
    const tx = {
      $queryRaw: zugaenglich(false),
      client: { findFirst: vi.fn().mockResolvedValue({ id: a }) },
      mandateStructureVersion: {
        findFirst: vi.fn().mockResolvedValue({ id: b, contentHash: 'x', nodes: [], edges: [] }),
      },
    } as unknown as TxClient;
    await expect(loadStructureTx(tx, session, a)).rejects.toThrow('Kein Zugriff');
  });
  it('rejects a stale revision before creating any snapshot', async () => {
    const create = vi.fn();
    const tx = {
      $queryRaw: vi.fn(),
      $executeRaw: vi.fn(),
      client: { findFirst: vi.fn().mockResolvedValue({ id: a }) },
      mandateStructureVersion: { findFirst: vi.fn().mockResolvedValue(null), create },
    } as unknown as TxClient;
    await expect(
      saveStructureTx(tx, session, {
        clientId: a,
        expectedRevision: 2,
        note: '',
        nodes: [{ key: a, kind: 'CLIENT', label: 'A', linkedClientId: a, x: 0, y: 0 }],
        edges: [],
      }),
    ).rejects.toThrow('inzwischen');
    expect(create).not.toHaveBeenCalled();
  });
  it('replaces an anonymized linked mandate and its former name by a neutral node', async () => {
    const node = (key: string, label: string, linkedClientId: string | null) => ({
      key,
      kind: linkedClientId ? ('CLIENT' as const) : ('ORGANIZATION' as const),
      label,
      linkedClientId,
      x: 0,
      y: 0,
    });
    const extern = '33333333-3333-4333-8333-333333333333';
    const stored = {
      clientId: a,
      expectedRevision: 1,
      note: 'max beispiel ist beteiligt, Max Beispielhaft nicht.',
      nodes: [
        node(a, 'A', a),
        node(b, 'Max Beispiel', b),
        node(extern, 'Max Beispiel & Co.', null),
      ],
      edges: [
        { from: b, to: a, kind: 'CAPITAL' as const, percentage: 50, note: 'Notarvertrag' },
        { from: extern, to: a, kind: 'CONTROL' as const, percentage: null, note: 'Register' },
      ],
    };
    const tx = {
      $queryRaw: zugaenglich(),
      client: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({ id: a })
          .mockResolvedValueOnce({ kind: 'JURPERS', anonymizedAt: null })
          .mockResolvedValueOnce({ kind: 'NATPERS', anonymizedAt: new Date() }),
      },
      mandateStructureVersion: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'version',
          revision: 1,
          contentHash: structureHash(stored),
          note: stored.note,
          createdAt: new Date(),
          nodes: stored.nodes.map(({ key, ...n }) => ({ ...n, id: key, nodeKey: key })),
          edges: stored.edges.map(({ from, to, ...e }) => ({
            ...e,
            fromNodeId: from,
            toNodeId: to,
          })),
        }),
      },
    } as unknown as TxClient;
    const loaded = await loadStructureTx(tx, session, a);
    expect(loaded).toMatchObject({
      anonymisiert: true,
      contentHash: structureHash(stored),
      input: {
        note: 'Anonymisierter Mandant ist beteiligt, Max Beispielhaft nicht.',
        nodes: [
          { label: 'A', linkedClientId: a },
          { kind: 'PERSON', label: 'Anonymisierter Mandant', linkedClientId: null },
          { label: 'Anonymisierter Mandant & Co.' },
        ],
        edges: [{ note: '' }, { note: 'Register' }],
      },
    });
  });
  it('refuses a stored structure whose current content does not match its bound hash', async () => {
    const tx = {
      $queryRaw: zugaenglich(),
      client: { findFirst: vi.fn().mockResolvedValue({ id: a }) },
      mandateStructureVersion: {
        findFirst: vi.fn().mockResolvedValue({
          id: b,
          revision: 1,
          contentHash: '0'.repeat(64),
          note: '',
          createdAt: new Date(),
          nodes: [
            {
              id: a,
              nodeKey: a,
              kind: 'CLIENT',
              label: 'Altered',
              linkedClientId: a,
              x: 0,
              y: 0,
            },
          ],
          edges: [],
        }),
      },
    } as unknown as TxClient;
    await expect(loadStructureTx(tx, session, a)).rejects.toThrow('Quellenhash');
  });
});
describe('WORKFLOW-DEPENDENCY-001 access at mutation', () => {
  it('names a missing step instead of blaming the selection', async () => {
    const tx = {
      $executeRaw: vi.fn(),
      workflowItem: { findMany: vi.fn().mockResolvedValue([{ id: 'one' }]) },
    } as unknown as TxClient;
    await expect(changeDependencyTx(tx, session, 'one', 'two')).rejects.toThrow('nicht gefunden');
    await expect(changeDependencyTx(tx, session, 'one', 'one')).rejects.toThrow('unterschiedliche');
  });
  it('records nothing when the connection to remove or add does not change', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ between: null }]),
      $executeRaw: vi.fn(),
      workflowItem: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'one', instance: { clientId: a, assessmentYear: 2025 } },
          { id: 'two', instance: { clientId: b, assessmentYear: 2025 } },
        ]),
      },
      workflowDependency: {
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    } as unknown as TxClient;
    await expect(changeDependencyTx(tx, session, 'one', 'two', true)).rejects.toThrow(
      'besteht nicht mehr',
    );
    await changeDependencyTx(tx, session, 'one', 'two');
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it('rejects a hidden endpoint before inserting or removing an edge', async () => {
    mocks.access.mockImplementation(async (_tx, _session, id) => {
      if (id === b) throw new Error('denied');
    });
    const createMany = vi.fn(),
      deleteMany = vi.fn();
    const tx = {
      $queryRaw: vi.fn(),
      $executeRaw: vi.fn(),
      workflowItem: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'one', instance: { clientId: a } },
          { id: 'two', instance: { clientId: b } },
        ]),
      },
      workflowDependency: { createMany, deleteMany },
    } as unknown as TxClient;
    await expect(changeDependencyTx(tx, session, 'one', 'two')).rejects.toThrow();
    expect(createMany).not.toHaveBeenCalled();
    expect(deleteMany).not.toHaveBeenCalled();
  });
});
describe('VDB-PREPARATION-001 evidence and concurrent status', () => {
  afterEach(() => vi.useRealTimers());
  const input = {
    poaId: a,
    expectedRevision: 1,
    status: 'REPORTED',
    recordedAt: '2026-01-01',
    externalReference: '',
    evidenceVersionId: b,
    note: 'External receipt attached',
  };
  function tx(previous = { status: 'PREPARED', revision: 1 }) {
    return {
      $queryRaw: vi.fn(),
      $executeRaw: vi.fn(),
      powerOfAttorney: {
        findFirst: vi.fn().mockResolvedValue({ id: a, clientId: a, status: 'SIGNED' }),
      },
      vdbRecord: { findFirst: vi.fn().mockResolvedValue(previous), create: vi.fn() },
      documentVersion: { findFirst: vi.fn().mockResolvedValue(null) },
    };
  }
  it('records the Berlin calendar day at summer midnight using the existing date encoding', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-30T22:00:00Z'));
    const db = tx();
    db.documentVersion.findFirst.mockResolvedValue({ id: b });
    db.vdbRecord.create.mockResolvedValue({ id: a, revision: 2, status: 'REPORTED' });
    await recordVdbStateTx(db as unknown as TxClient, session, {
      ...input,
      recordedAt: '2026-07-01',
    });
    expect(db.vdbRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ recordedAt: new Date('2026-07-01T00:00:00Z') }),
    });
  });
  it.each(['2027-01-02', '2026-02-30', '2026-12-31T12:00:00Z'])(
    'rejects a future or malformed calendar day (%s) before appending evidence',
    async (recordedAt) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-31T23:00:00Z'));
      const db = tx();
      db.documentVersion.findFirst.mockResolvedValue({ id: b });
      await expect(
        recordVdbStateTx(db as unknown as TxClient, session, { ...input, recordedAt }),
      ).rejects.toThrow('Nachweisdatum');
      expect(db.vdbRecord.create).not.toHaveBeenCalled();
      expect(mocks.audit).not.toHaveBeenCalled();
    },
  );
  it('rejects stale external state without writing an event', async () => {
    const db = tx({ status: 'REPORTED', revision: 2 });
    await expect(recordVdbStateTx(db as unknown as TxClient, session, input)).rejects.toThrow(
      'geändert',
    );
    expect(db.vdbRecord.create).not.toHaveBeenCalled();
  });
  it('requires a clean same-mandate evidence version for reported state', async () => {
    const db = tx();
    await expect(recordVdbStateTx(db as unknown as TxClient, session, input)).rejects.toThrow(
      'Nachweis',
    );
    expect(db.documentVersion.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          document: expect.objectContaining({ clientId: a, tenantId: 'tenant' }),
        }),
      }),
    );
    expect(db.vdbRecord.create).not.toHaveBeenCalled();
  });
  it('uses the state after acquiring the lock, rejecting a concurrently revoked power', async () => {
    const db = tx();
    db.powerOfAttorney.findFirst
      .mockResolvedValueOnce({ id: a, clientId: a, status: 'SIGNED' })
      .mockResolvedValueOnce({ id: a, clientId: a, status: 'REVOKED' });
    await expect(recordVdbStateTx(db as unknown as TxClient, session, input)).rejects.toThrow(
      'technisch bestätigt',
    );
    expect(db.vdbRecord.create).not.toHaveBeenCalled();
  });
});

describe('CLIENT-OFFBOARDING-001 verified scope and mandate end', () => {
  function db() {
    return {
      $queryRaw: vi.fn().mockResolvedValue([]),
      $executeRaw: vi.fn(),
      client: {
        findFirst: vi.fn().mockResolvedValue({ id: a, name: 'Mandat', mandateEndedAt: null }),
        update: vi.fn(),
      },
      document: { findMany: vi.fn().mockResolvedValue([]) },
      taxDeadline: { findMany: vi.fn().mockResolvedValue([]) },
      taxNotice: { findMany: vi.fn().mockResolvedValue([]) },
      request: { findMany: vi.fn().mockResolvedValue([]) },
      clientContact: { findMany: vi.fn().mockResolvedValue([{ id: b }]) },
      gwgCheck: { findMany: vi.fn().mockResolvedValue([]) },
      gwgOnboardingInvite: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      mandateOffboarding: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: b }),
        update: vi.fn(),
      },
      mandateArtifact: {
        findMany: vi.fn().mockResolvedValue([
          {
            groupKey: 'PROTOCOL',
            status: 'READY',
            documentVersion: { scanStatus: 'CLEAN', scanCompletedAt: new Date(), document: {} },
          },
        ]),
      },
      mandateOffboardingDocument: { deleteMany: vi.fn(), createMany: vi.fn() },
    };
  }
  const input = {
    clientId: a,
    expectedHash: 'stale',
    endDate: '2026-01-01',
    versionIds: [],
    sensitiveVersionIds: [],
    recipient: 'Nachfolger Kanzlei, Teststraße 1',
    handoverNote: 'Open matters reviewed',
    retentionNote: 'Exceptions require review',
  };
  it('denies employees before loading the source record', async () => {
    mocks.admin.mockReturnValue(false);
    const data = db();
    await expect(prepareOffboardingTx(data as unknown as TxClient, session, input)).rejects.toThrow(
      'ADMIN/PARTNER',
    );
    expect(data.client.findFirst).not.toHaveBeenCalled();
  });
  it('rejects a changed source and leaves every selection untouched', async () => {
    const data = db();
    await expect(prepareOffboardingTx(data as unknown as TxClient, session, input)).rejects.toThrow(
      'Akte hat sich geändert',
    );
    expect(data.mandateOffboarding.create).not.toHaveBeenCalled();
    expect(data.mandateOffboardingDocument.deleteMany).not.toHaveBeenCalled();
  });
  it('rejects a forged document version even when the source hash is current', async () => {
    const data = db();
    const source = await offboardingSourceTx(data as unknown as TxClient, session, a);
    await expect(
      prepareOffboardingTx(data as unknown as TxClient, session, {
        ...input,
        expectedHash: source.hash,
        versionIds: [b],
      }),
    ).rejects.toThrow('Dokumentfassung');
    expect(data.mandateOffboarding.create).not.toHaveBeenCalled();
  });
  it('requires an extra sensitive release without using portal visibility as handover permission', async () => {
    const data = db();
    data.document.findMany.mockResolvedValue([
      {
        id: a,
        title: 'Interner Nachweis',
        classification: 'STAFF_PRIVATE',
        requiresPayrollAccess: false,
        sharedWithClientAt: null,
        versions: [
          {
            id: b,
            scanStatus: 'CLEAN',
            scanCompletedAt: new Date(),
            sha256: Buffer.alloc(32),
            sizeBytes: 100n,
          },
        ],
      },
    ] as never);
    const source = await offboardingSourceTx(data as unknown as TxClient, session, a);
    expect(source.snapshot.documents).toHaveLength(1);
    expect(data.document.findMany.mock.calls[0]?.[0]).not.toHaveProperty(
      'where.sharedWithClientAt',
    );
    await expect(
      prepareOffboardingTx(data as unknown as TxClient, session, {
        ...input,
        expectedHash: source.hash,
        versionIds: [b],
      }),
    ).rejects.toThrow('zusätzliche');
    await prepareOffboardingTx(data as unknown as TxClient, session, {
      ...input,
      expectedHash: source.hash,
      versionIds: [b],
      sensitiveVersionIds: [b],
    });
    expect(data.mandateOffboardingDocument.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          documentVersionId: b,
          sensitiveApproved: true,
          approvedBy: 'staff',
          approvedAt: expect.any(Date),
        }),
      ],
    });
  });
  it('does not complete a handover whose current protocol and ZIP parts are not archived', async () => {
    const data = db();
    const source = await offboardingSourceTx(data as unknown as TxClient, session, a);
    data.mandateOffboarding.findFirst.mockResolvedValue({
      ...input,
      documents: [],
      id: b,
      clientId: a,
      sourceHash: source.hash,
      endDate: new Date(input.endDate),
      completedAt: null,
    } as never);
    data.mandateArtifact.findMany.mockResolvedValue([]);
    await expect(
      finishOffboardingTx(
        data as unknown as TxClient,
        session,
        b,
        handoverPreparationHash({
          ...input,
          documents: [],
          sourceHash: source.hash,
          endDate: new Date(input.endDate),
        }),
      ),
    ).rejects.toThrow('vollständig archivieren');
    expect(data.client.update).not.toHaveBeenCalled();
  });
  it('rejects an old completion tab after the recipient changes even when the document source stays identical', async () => {
    const data = db();
    const source = await offboardingSourceTx(data as unknown as TxClient, session, a);
    const reviewed = {
      ...input,
      documents: [],
      sourceHash: source.hash,
      endDate: new Date(input.endDate),
    };
    data.mandateOffboarding.findFirst.mockResolvedValue({
      ...reviewed,
      recipient: 'Anderer Empfänger, Markt 2',
      id: b,
      clientId: a,
      completedAt: null,
    } as never);
    await expect(
      finishOffboardingTx(
        data as unknown as TxClient,
        session,
        b,
        handoverPreparationHash(reviewed),
      ),
    ).rejects.toThrow('Empfänger');
    expect(data.client.update).not.toHaveBeenCalled();
  });
  it('does not end a mandate when an open deadline changed after preparation', async () => {
    const data = db();
    const source = await offboardingSourceTx(data as unknown as TxClient, session, a);
    data.mandateOffboarding.findFirst.mockResolvedValue({
      ...input,
      documents: [],
      id: b,
      clientId: a,
      sourceHash: source.hash,
      endDate: new Date(input.endDate),
      completedAt: null,
    } as never);
    data.taxDeadline.findMany.mockResolvedValue([
      { id: b, kind: 'EST', period: '2026', dueDate: new Date('2026-09-30'), status: 'PLANNED' },
    ] as never);
    await expect(
      finishOffboardingTx(
        data as unknown as TxClient,
        session,
        b,
        handoverPreparationHash({
          ...input,
          documents: [],
          sourceHash: source.hash,
          endDate: new Date(input.endDate),
        }),
      ),
    ).rejects.toThrow('Akte oder Mandatsstatus');
    expect(data.client.update).not.toHaveBeenCalled();
  });
  it('sets the reviewed actual date and cancels open GwG invites', async () => {
    const data = db();
    const source = await offboardingSourceTx(data as unknown as TxClient, session, a);
    data.mandateOffboarding.findFirst.mockResolvedValue({
      ...input,
      documents: [],
      id: b,
      clientId: a,
      sourceHash: source.hash,
      endDate: new Date(input.endDate),
      completedAt: null,
    } as never);
    await expect(
      finishOffboardingTx(
        data as unknown as TxClient,
        session,
        b,
        handoverPreparationHash({
          ...input,
          documents: [],
          sourceHash: source.hash,
          endDate: new Date(input.endDate),
        }),
      ),
    ).resolves.toEqual({ clientId: a });
    expect(data.client.update).toHaveBeenCalledWith({
      where: { id: a },
      data: { mandateEndedAt: new Date(input.endDate) },
    });
    // CLIENT-MANDATE-LIFECYCLE-001: Offene GwG-Einladungen enden mit dem Mandat.
    expect(data.gwgOnboardingInvite.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { tenantId: 'tenant', clientId: a, status: { in: ['PENDING', 'STARTED'] } },
      data: expect.objectContaining({
        status: 'CANCELLED',
        cancelledByStaff: 'staff',
        cancellationReason: 'Mandat beendet',
        tokenHash: '',
      }),
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        after: expect.objectContaining({
          cancelledGwgInvites: 1,
          retentionDecision: 'manual_review_only',
        }),
      }),
    );
  });
});
