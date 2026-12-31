// Fachkatalog: DOC-VERSION-IMMUTABILITY-001
// Fachkatalog: DOC-RETENTION-CLASS-001
// Fachkatalog: DOC-UPLOAD-JOURNAL-001
// Fachkatalog: AUDIT-HASH-CHAIN-001
// Review-Finding K-03: der Retag-Service (server/documents/retag.ts) gegen echtes
// PostgreSQL — App-Rolle mit RLS, Versions-Trigger (Immutability), das
// Upload-Journal samt app.settle_storage_intent, Audit-Hash-Chain und die echte
// Mandanten-Zugriffsprüfung. Ersetzt werden nur Session, Object Store (Fake mit
// fester Speicheridentität) und die Verbindungsgrenze (zum Zählen der
// Transaktionen).
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '@taxtronik/db/prisma-adapter';
import type { TenantContext, TxClient } from '@taxtronik/db';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { EvidenceService, LocalTimestampAdapter, type AuditEventInput } from '@taxtronik/evidence';
import type { CommitDocumentResult, PreparedBytesCommit } from '@taxtronik/storage';
import type { StaffCtx } from '@/server/actions/staff-action';
import type { StaffSession } from '@/server/auth/staff';
import { createVerifiedLegalEntityGwgFixture } from '@taxtronik/db/testing/gwg-fixture';

type OwnerClient = InstanceType<typeof PrismaClient>;

const fixture = vi.hoisted(() => {
  const state = {
    owner: null as unknown as OwnerClient,
    inTransaction: false,
    transactions: 0,
    run: async (_ctx: TenantContext, _run: (tx: TxClient) => unknown): Promise<unknown> =>
      undefined,
    /** Eigene Systemtransaktionen des Upload-Journals (storage-intent.ts). */
    journal: async (_tenantId: string, _run: (tx: TxClient) => unknown): Promise<unknown> =>
      undefined,
    record: async (_tx: TxClient, _event: AuditEventInput): Promise<unknown> => undefined,
  };
  return { state };
});

/** Bytes eines Bestandsobjekts; die Versionszeilen tragen ihren echten Hash. */
const storedBytes = vi.hoisted(
  () => (bucket: string, key: string) => Buffer.from(`%PDF-1.7 Bestand ${bucket}/${key}`),
);

/** Object-Store-Fake: feste Identität je Absicht, Aufrufe zum Nachprüfen. */
const store = vi.hoisted(() => ({
  prepared: [] as Array<Record<string, unknown>>,
  deleted: [] as unknown[][],
  /** Verlängerte Object-Locks: Objektversion und neues Ende. */
  extended: [] as Array<{ versionId: string; retainUntil: Date }>,
  extendFails: false,
  /** Läuft im bedingten PUT, also nach Journal und vor dem Commit. */
  duringPut: null as null | (() => Promise<void>),
}));

vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: (ctx: TenantContext, run: (tx: TxClient) => unknown) =>
    fixture.state.run(ctx, run),
}));
vi.mock('@taxtronik/db/tenant-context', () => ({
  withTenantContext: (ctx: TenantContext, run: (tx: TxClient) => unknown) =>
    fixture.state.run(ctx, run),
  withSystemContext: (tenant: string, run: (tx: TxClient) => unknown) =>
    fixture.state.journal(tenant, run),
}));
vi.mock('@taxtronik/storage', async () => {
  const { createHash: hash, randomUUID: uuid } = await import('node:crypto');
  const { classificationToTier } = await import('@taxtronik/storage/tiers');
  const { UploadRejectedError } = await import('@taxtronik/storage/errors');
  const { getBucketForTier, ObjectLockExtensionError } =
    await vi.importActual<typeof import('@taxtronik/storage')>('@taxtronik/storage');
  const retentionYears: Record<string, number> = {
    GOBD_INVOICE: 8,
    GOBD_CONTRACT: 6,
    GOBD_TAX: 10,
  };
  return {
    UploadRejectedError,
    ObjectLockExtensionError,
    getBucketForTier,
    extendObjectLockRetention: async (ref: { versionId: string }, retainUntil: Date) => {
      if (store.extendFails) {
        throw new ObjectLockExtensionError('OBJECT_LOCK_EXTEND_UNVERIFIED', 'Attrappe');
      }
      store.extended.push({ versionId: ref.versionId, retainUntil });
      return { status: 'VERLAENGERT', mode: 'COMPLIANCE', retainUntil };
    },
    classificationToTier,
    // Wie packages/storage: Vertrag 6, Rechnung 8, Steuer und unbekannt 10 Jahre.
    gobdRetentionYears: (classification?: string) =>
      (classification && retentionYears[classification]) || 10,
    // R-05: geprüfter Leseweg; Ort und Erwartung prüft der Unit-Test (retag-race).
    fetchVerifiedObjectBytes: async (ref: { bucket: string; key: string }) =>
      storedBytes(ref.bucket, ref.key),
    prepareBytesCommitWithTier: async (input: {
      fileData: Buffer;
      tier: 'NONE' | 'GWG' | 'GOBD';
      tenantId: string;
      classification?: string;
      retentionYears?: number;
      retentionAnchor?: Date;
    }): Promise<PreparedBytesCommit> => {
      store.prepared.push({ ...input, fileData: undefined });
      const immutable = input.tier !== 'NONE';
      const anchor = input.retentionAnchor ?? new Date();
      return {
        tier: input.tier,
        tenantId: input.tenantId,
        targetBucket: getBucketForTier(input.tier, input.classification),
        targetKey: `tenants/${input.tenantId}/${input.tier.toLowerCase()}/retag-${uuid()}.bin`,
        sha256: hash('sha256').update(input.fileData).digest(),
        sizeBytes: BigInt(input.fileData.length),
        immutable,
        retentionUntil: immutable
          ? new Date(Date.UTC(anchor.getUTCFullYear() + (input.retentionYears ?? 5) + 1, 0, 1))
          : null,
        detectedMime: 'application/pdf',
      };
    },
    commitPreparedBytes: async ({
      prepared,
    }: {
      fileData: Buffer;
      prepared: PreparedBytesCommit;
    }): Promise<CommitDocumentResult> => {
      await store.duringPut?.();
      return {
        targetBucket: prepared.targetBucket,
        targetKey: prepared.targetKey,
        storageVersionId: `object-version-${uuid()}`,
        sha256: Buffer.from(prepared.sha256),
        sizeBytes: prepared.sizeBytes,
        immutable: prepared.immutable,
        retentionUntil: prepared.retentionUntil,
        detectedMime: prepared.detectedMime,
      };
    },
    deleteObject: async (...args: unknown[]) => void store.deleted.push(['object', ...args]),
    deleteObjectVersion: async (...args: unknown[]) =>
      void store.deleted.push(['version', ...args]),
  };
});
vi.mock('@/server/container', () => ({
  evidenceService: {
    record: (tx: TxClient, event: AuditEventInput) => fixture.state.record(tx, event),
  },
}));

import { retagDocuments } from '../retag';
import { retagEinzeln } from './retag-einzeln';

const NOT_FOUND = 'Dokument oder Version nicht gefunden.';
const VERSION_DRIFT =
  'Neue Dokumentversion während der Umklassifizierung erkannt. Bitte erneut versuchen.';

dbSuite('K-03 Retag-Service gegen PostgreSQL', () => {
  const owner = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_URL)),
  });
  const app = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_APP_URL)),
  });
  const evidence = new EvidenceService(new LocalTimestampAdapter());
  let tenantId: string, staffId: string, openClient: string, secretClient: string;
  let generalType: string, lettersType: string, privateType: string, invoiceType: string;
  let contractType: string, taxType: string, customInvoiceType: string, gwgType: string;
  let staff: StaffCtx;

  beforeAll(async () => {
    fixture.state.owner = owner;
    const suffix = randomUUID();
    tenantId = (await owner.tenant.create({ data: { slug: `k03-${suffix}`, name: 'K-03 Retag' } }))
      .id;
    // Mitarbeiter ohne Admin-Rolle: die Mandanten-Zugriffsprüfung entscheidet wirklich.
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `k03-${suffix}@example.test`,
          fullName: 'K-03 Mitarbeiter',
          passwordHash: 'x',
          roles: { create: { role: 'EMPLOYEE' } },
        },
      })
    ).id;
    // Dokumente brauchen aktive Mandanten (GwG-Schranke): erst die verifizierte
    // GwG-Prüfung über die fail-closed Fixture, dann allow_active.
    const activeClient = async (name: string, vertraulich: boolean) => {
      const clientId = (
        await owner.client.create({
          data: { tenantId, kind: 'JURPERS', name, vertraulich, allowActive: false },
        })
      ).id;
      await createVerifiedLegalEntityGwgFixture(owner, {
        tenantId,
        clientId,
        verifiedBy: staffId,
        registerNumber: `HRB-K03-${randomUUID()}`,
      });
      await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
      return clientId;
    };
    openClient = await activeClient('K-03 offen', false);
    secretClient = await activeClient('K-03 vertraulich', true);
    const type = async (
      name: string,
      tier: 'NONE' | 'GWG' | 'GOBD',
      classificationKey: string | null,
      retentionYears: number | null,
    ) =>
      (
        await owner.documentType.create({
          data: { tenantId, name, tier, classificationKey, retentionYears },
        })
      ).id;
    generalType = await type('Allgemein', 'NONE', 'GENERAL', null);
    lettersType = await type('Korrespondenz', 'NONE', null, null);
    privateType = await type('Interne Notiz', 'NONE', 'STAFF_PRIVATE', null);
    invoiceType = await type('Rechnung', 'GOBD', 'GOBD_INVOICE', 8);
    contractType = await type('Vertrag', 'GOBD', 'GOBD_CONTRACT', 6);
    taxType = await type('Steuerunterlage', 'GOBD', 'GOBD_TAX', 10);
    customInvoiceType = await type('Eingangsrechnung (eigener Typ)', 'GOBD', null, 8);
    gwgType = await type('GwG-Nachweis', 'GWG', 'GWG_EVIDENCE', 5);

    const ctx: TenantContext = { tenantId, actorId: staffId, actorType: 'STAFF' };
    fixture.state.run = async (context, run) => {
      expect(context).toEqual(ctx);
      expect(fixture.state.inTransaction).toBe(false);
      fixture.state.transactions++;
      fixture.state.inTransaction = true;
      try {
        return await app.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT set_config('app.current_tenant_id',${tenantId},true), set_config('app.current_actor_id',${staffId},true), set_config('app.current_actor_type','STAFF',true)`;
          return run(tx);
        });
      } finally {
        fixture.state.inTransaction = false;
      }
    };
    // Das Journal darf weder in der Fachtransaktion laufen noch neben ihr warten.
    fixture.state.journal = async (tenant, run) => {
      expect(tenant).toBe(tenantId);
      expect(fixture.state.inTransaction).toBe(false);
      return app.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.current_tenant_id',${tenantId},true), set_config('app.current_actor_type','SYSTEM',true)`;
        return run(tx);
      });
    };
    fixture.state.record = (tx, event) => evidence.record(tx, event);
    staff = {
      session: {
        user: { tenantId, staffId, roles: ['EMPLOYEE'], permissions: [] },
      } as unknown as StaffSession,
      ctx,
      tenantId,
      staffId,
    };
  });

  beforeEach(() => {
    fixture.state.transactions = 0;
    store.prepared = [];
    store.deleted = [];
    store.extended = [];
    store.extendFails = false;
    store.duringPut = null;
  });

  afterAll(async () => {
    // Wie die übrigen DB-Suiten: der synthetische Tenant bleibt mit seinen
    // append-only Audit-Zeilen in der Wegwerf-Datenbank; Evidence-Guards bleiben aktiv.
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  type VersionSeed = {
    immutable?: boolean;
    scanStatus?: 'CLEAN' | 'PENDING';
    mimeType?: string | null;
  };
  type Seed = VersionSeed & {
    clientId?: string | null;
    typeId?: string;
    classification?: 'GENERAL' | 'GOBD_INVOICE' | 'GOBD_CONTRACT' | 'GOBD_TAX' | 'GWG_EVIDENCE';
    /** Weitere Fassungen nach der ersten. */
    later?: VersionSeed[];
  };

  /** Eine Fassung im Bestand; geschützte Fassungen tragen eine Objektversion. */
  function seedVersion(documentId: string, versionNo: number, seed: VersionSeed) {
    const immutable = seed.immutable ?? false;
    const pending = seed.scanStatus === 'PENDING';
    const storageBucket = immutable ? 'gobd' : 'general';
    const storageKey = `tenants/${tenantId}/${immutable ? 'gobd' : 'none'}/${documentId}-v${versionNo}.bin`;
    const bytes = storedBytes(storageBucket, storageKey);
    return owner.documentVersion.create({
      data: {
        documentId,
        versionNo,
        storageBucket,
        storageKey,
        storageVersionId: immutable ? `seed-version-${randomUUID()}` : null,
        sha256: createHash('sha256').update(bytes).digest(),
        sizeBytes: BigInt(bytes.length),
        immutable,
        scanStatus: pending ? 'PENDING' : 'CLEAN',
        scanCompletedAt: pending ? null : new Date(),
        mimeType: seed.mimeType ?? null,
        createdById: staffId,
      },
    });
  }

  /** Dokument mit einer oder mehreren Fassungen. */
  async function document(title: string, seed: Seed = {}) {
    const created = await owner.document.create({
      data: {
        tenantId,
        clientId: seed.clientId === undefined ? openClient : seed.clientId,
        title,
        classification: seed.classification ?? 'GENERAL',
        documentTypeId: seed.typeId ?? generalType,
        mimeType: 'application/pdf',
        createdAt: new Date('2026-02-10T09:00:00.000Z'),
      },
    });
    const version = await seedVersion(created.id, 1, seed);
    const later = [];
    for (const [index, next] of (seed.later ?? []).entries()) {
      later.push(await seedVersion(created.id, index + 2, next));
    }
    return { id: created.id, version, later };
  }

  const audits = (resourceIds: string[]) =>
    owner.auditLog.findMany({
      where: { tenantId, resourceId: { in: resourceIds }, action: 'document.retag' },
      orderBy: { id: 'asc' },
      select: { resourceId: true, before: true, after: true },
    });

  const versions = (documentId: string) =>
    owner.documentVersion.findMany({ where: { documentId }, orderBy: { versionNo: 'asc' } });

  const journal = (storageKey: string) =>
    owner.storageOrphan.findMany({ where: { tenantId, storageKey } });

  async function expectIntactChainTail() {
    const tail = await owner.auditLog.findMany({
      where: { tenantId },
      orderBy: { id: 'desc' },
      take: 20,
      select: { prevHash: true, thisHash: true },
    });
    for (let index = 0; index < tail.length - 1; index++) {
      expect(
        Buffer.from(tail[index]!.prevHash).equals(Buffer.from(tail[index + 1]!.thisHash)),
      ).toBe(true);
    }
  }

  it('ändert den Datei-Typ gleicher Stufe als reine Metadatenänderung', async () => {
    const doc = await document('Brief');

    const result = await retagEinzeln(staff, doc.id, { documentTypeId: lettersType });

    expect(result).toEqual({ ok: true, changed: true, clientId: openClient });
    // Ziel, Laden, dann eine Schreibtransaktion; kein Object-Store-Zugriff.
    expect(fixture.state.transactions).toBe(3);
    expect(store.prepared).toEqual([]);
    expect(
      await owner.document.findUnique({
        where: { id: doc.id },
        select: { classification: true, documentTypeId: true, retentionUntil: true },
      }),
    ).toEqual({ classification: 'GENERAL', documentTypeId: lettersType, retentionUntil: null });
    expect(await versions(doc.id)).toEqual([doc.version]);
    expect(await audits([doc.id])).toEqual([
      {
        resourceId: doc.id,
        before: { classification: 'GENERAL', tier: 'NONE' },
        after: { classification: 'GENERAL', tier: 'NONE', reStored: false },
      },
    ]);
    await expectIntactChainTail();
  });

  it('lässt ein Dokument mit dem Ziel-Typ unverändert: kein Write, kein Audit', async () => {
    const doc = await document('Schon allgemein');

    await expect(retagEinzeln(staff, doc.id, { documentTypeId: generalType })).resolves.toEqual({
      ok: true,
      changed: false,
    });
    expect(fixture.state.transactions).toBe(2);
    expect(await audits([doc.id])).toEqual([]);
  });

  it('lehnt vor jedem Write ab: Herabstufung, offener Upload, fremder Mandant, unbekannt', async () => {
    const gobd = await document('Rechnung', {
      typeId: invoiceType,
      classification: 'GOBD_INVOICE',
      immutable: true,
    });
    const pending = await document('Upload läuft', { scanStatus: 'PENDING' });
    const secret = await document('Vertraulich', { clientId: secretClient });

    await expect(retagEinzeln(staff, gobd.id, { documentTypeId: generalType })).resolves.toEqual({
      ok: false,
      error: expect.stringContaining('Herabstufung nicht möglich'),
    });
    await expect(retagEinzeln(staff, pending.id, { documentTypeId: invoiceType })).resolves.toEqual(
      {
        ok: false,
        error: 'Upload oder Virenprüfung einer Version ist noch nicht abgeschlossen.',
      },
    );
    // Verborgen und unbekannt klingen gleich.
    await expect(retagEinzeln(staff, secret.id, { documentTypeId: lettersType })).resolves.toEqual({
      ok: false,
      error: NOT_FOUND,
    });
    await expect(
      retagEinzeln(staff, randomUUID(), { classification: 'GOBD_TAX' }),
    ).resolves.toEqual({ ok: false, error: NOT_FOUND });

    // Je Aufruf nur Ziel und Stand lesen; nichts journalisiert oder geschrieben.
    expect(fixture.state.transactions).toBe(8);
    expect(store.prepared).toEqual([]);
    expect(await audits([gobd.id, pending.id, secret.id])).toEqual([]);
    expect(await versions(gobd.id)).toEqual([gobd.version]);
  });

  it('stuft NONE → GoBD journal-first hoch: die Version zeigt auf die geschützte Kopie', async () => {
    const doc = await document('Beleg');

    const result = await retagEinzeln(staff, doc.id, { documentTypeId: invoiceType });

    expect(result).toEqual({ ok: true, changed: true, clientId: openClient });
    // Ziel, Laden, Vorprüfung, Commit-Transaktion (das Journal läuft über die Owner-Verbindung).
    expect(fixture.state.transactions).toBe(4);
    expect(store.prepared).toEqual([
      expect.objectContaining({
        tier: 'GOBD',
        classification: 'GOBD_INVOICE',
        retentionYears: 8,
        retentionAnchor: new Date('2026-02-10T09:00:00.000Z'),
      }),
    ]);
    const [version] = await versions(doc.id);
    expect(version).toMatchObject({
      id: doc.version.id,
      versionNo: 1,
      storageBucket: 'gobd',
      immutable: true,
      scanStatus: 'CLEAN',
    });
    expect(version!.storageKey).toMatch(new RegExp(`^tenants/${tenantId}/gobd/retag-`));
    expect(version!.storageVersionId).toMatch(/^object-version-/);
    const retentionUntil = new Date(Date.UTC(2035, 0, 1));
    expect(
      await owner.document.findUnique({
        where: { id: doc.id },
        select: { classification: true, documentTypeId: true, retentionUntil: true },
      }),
    ).toEqual({ classification: 'GOBD_INVOICE', documentTypeId: invoiceType, retentionUntil });
    // Die Speicherabsicht ist über app.settle_storage_intent abgeschlossen.
    expect(await journal(version!.storageKey)).toEqual([
      expect.objectContaining({
        source: 'staff.document.retag',
        intent: true,
        storageVersionId: version!.storageVersionId,
        resolution: 'REFERENCED',
        cleanedAt: expect.any(Date),
      }),
    ]);
    expect(await audits([doc.id])).toEqual([
      {
        resourceId: doc.id,
        before: { classification: 'GENERAL', tier: 'NONE' },
        after: {
          classification: 'GOBD_INVOICE',
          tier: 'GOBD',
          reStored: true,
          retentionYears: 8,
          storageBucket: 'gobd',
          appendedVersion: false,
          securedVersions: [1],
        },
      },
    ]);
    // Das alte ungeschützte Objekt wird nach dem Commit entfernt.
    expect(store.deleted).toEqual([['object', 'general', doc.version.storageKey]]);
    await expectIntactChainTail();
  });

  it('legt Interna in den Bucket, den das Portal nicht erreicht, und holt sie von dort zurück', async () => {
    const doc = await document('Notiz');

    await expect(retagEinzeln(staff, doc.id, { documentTypeId: privateType })).resolves.toEqual({
      ok: true,
      changed: true,
      clientId: openClient,
    });
    const [intern] = await versions(doc.id);
    expect(intern).toMatchObject({
      id: doc.version.id,
      storageBucket: 'staff-private',
      immutable: false,
      scanStatus: 'CLEAN',
    });
    expect(store.deleted).toEqual([['object', 'general', doc.version.storageKey]]);
    expect(await journal(intern!.storageKey)).toEqual([
      expect.objectContaining({ storageBucket: 'staff-private', resolution: 'REFERENCED' }),
    ]);

    await expect(
      retagEinzeln(staff, doc.id, { documentTypeId: generalType }),
    ).resolves.toMatchObject({ ok: true, changed: true });
    expect(await versions(doc.id)).toEqual([
      expect.objectContaining({ id: doc.version.id, storageBucket: 'general' }),
    ]);
    expect(store.deleted.at(-1)).toEqual(
      expect.arrayContaining(['staff-private', intern!.storageKey]),
    );
    await expectIntactChainTail();
  });

  // N52: Bis hierher sicherte die Höherstufung nur die neueste Fassung; die
  // Vorgänger blieben ungeschützt im allgemeinen Speicher.
  it.each([
    ['GoBD', () => invoiceType, 'gobd', new Date(Date.UTC(2035, 0, 1))],
    ['GwG', () => gwgType, 'gwg', new Date(Date.UTC(2032, 0, 1))],
  ] as const)(
    'sichert bei der Höherstufung nach %s jede Fassung, Nummer, Bytes und Typ bleiben',
    async (_name, target, bucket, retentionUntil) => {
      const doc = await document('Beleg mit Vorgängern', {
        mimeType: 'application/pdf',
        later: [{ mimeType: 'image/tiff' }, { mimeType: null }],
      });
      const before = [doc.version, ...doc.later];

      await expect(retagEinzeln(staff, doc.id, { documentTypeId: target() })).resolves.toEqual({
        ok: true,
        changed: true,
        clientId: openClient,
      });

      const after = await versions(doc.id);
      expect(after).toHaveLength(3);
      for (const [index, version] of after.entries()) {
        const source = before[index]!;
        expect(version).toEqual({
          ...source,
          storageBucket: bucket,
          storageKey: expect.stringMatching(new RegExp(`^tenants/${tenantId}/${bucket}/retag-`)),
          storageVersionId: expect.stringMatching(/^object-version-/),
          immutable: true,
        });
        expect(await journal(version.storageKey)).toEqual([
          expect.objectContaining({ intent: true, resolution: 'REFERENCED', retentionUntil }),
        ]);
      }
      expect(new Set(after.map((version) => version.storageKey)).size).toBe(3);
      expect(await owner.document.findUnique({ where: { id: doc.id } })).toMatchObject({
        documentTypeId: target(),
        retentionUntil,
      });
      expect(await audits([doc.id])).toEqual([
        expect.objectContaining({
          after: expect.objectContaining({ appendedVersion: false, securedVersions: [1, 2, 3] }),
        }),
      ]);
      expect(store.deleted).toEqual(
        before.map((version) => ['object', 'general', version.storageKey]),
      );
    },
  );

  it.each([
    ['die erneute Wahl desselben Typs', () => invoiceType],
    ['einen Typwechsel gleicher Stufe', () => customInvoiceType],
  ] as const)(
    'holt den Schutz älterer Fassungen über %s nach, ohne die geschützte zu berühren',
    async (_name, target) => {
      const doc = await document('Früher nur teilweise gesichert', {
        typeId: invoiceType,
        classification: 'GOBD_INVOICE',
        later: [{ immutable: true }],
      });

      await expect(retagEinzeln(staff, doc.id, { documentTypeId: target() })).resolves.toEqual({
        ok: true,
        changed: true,
        clientId: openClient,
      });

      const [first, second, ...rest] = await versions(doc.id);
      expect(rest).toEqual([]);
      expect(first).toMatchObject({
        id: doc.version.id,
        storageBucket: 'gobd',
        immutable: true,
        sha256: doc.version.sha256,
      });
      expect(second).toEqual(doc.later[0]);
      expect(await audits([doc.id])).toEqual([
        expect.objectContaining({
          after: expect.objectContaining({ reStored: true, securedVersions: [1] }),
        }),
      ]);
      // Danach ist nichts mehr nachzuholen.
      await expect(retagEinzeln(staff, doc.id, { documentTypeId: target() })).resolves.toEqual({
        ok: true,
        changed: false,
      });
    },
  );

  // Die Zuordnung zu einer GwG-Prüfung sperrt den Beweisinhalt. Die geschützte
  // Kopie derselben Bytes ändert ihn nicht und muss deshalb nachholbar bleiben.
  it('holt den Schutz älterer Fassungen auch bei einem zugeordneten GwG-Nachweis nach', async () => {
    const doc = await document('Zugeordneter Nachweis', {
      typeId: gwgType,
      classification: 'GWG_EVIDENCE',
      later: [{ immutable: true }],
    });
    const check = await owner.gwgCheck.create({
      data: { tenantId, clientId: openClient, status: 'DRAFT' },
    });
    await owner.gwgIdDocument.create({
      data: {
        gwgCheckId: check.id,
        type: 'HANDELSREGISTERAUSZUG',
        ownerName: 'Max Beispiel GmbH',
        documentId: doc.id,
      },
    });

    await expect(retagEinzeln(staff, doc.id, { documentTypeId: gwgType })).resolves.toEqual({
      ok: true,
      changed: true,
      clientId: openClient,
    });

    const [first, second] = await versions(doc.id);
    expect(first).toEqual({
      ...doc.version,
      storageBucket: 'gwg',
      storageKey: expect.stringMatching(/\/gwg\/retag-/),
      storageVersionId: expect.stringMatching(/^object-version-/),
      immutable: true,
    });
    expect(second).toEqual(doc.later[0]);
  });

  it('GWG-RETENTION-DESTRUCTION-001: lässt am zugeordneten GwG-Nachweis nur die geschützte Kopie derselben Bytes zu', async () => {
    const check = await owner.gwgCheck.create({
      data: { tenantId, clientId: openClient, status: 'DRAFT' },
    });
    const evidence = async (title: string) => {
      const created = await document(title, { typeId: gwgType, classification: 'GWG_EVIDENCE' });
      await owner.gwgIdDocument.create({
        data: {
          gwgCheckId: check.id,
          type: 'HANDELSREGISTERAUSZUG',
          ownerName: 'Max Beispiel GmbH',
          documentId: created.id,
        },
      });
      return created;
    };
    const doc = await evidence('Zugeordneter Nachweis, ungeschützt');
    const copy = {
      storageBucket: 'gwg',
      storageKey: `tenants/${tenantId}/gwg/kopie-${randomUUID()}.bin`,
      storageVersionId: 'objekt-v1',
      immutable: true,
    };
    for (const data of [
      { ...copy, storageVersionId: null },
      { ...copy, storageVersionId: ' ' },
      { ...copy, immutable: false },
      { ...copy, sha256: Buffer.alloc(32, 1) },
      { ...copy, sizeBytes: 1n },
      { ...copy, scanStatus: 'INFECTED' as const },
    ]) {
      await dbAbgewiesen(owner.documentVersion.update({ where: { id: doc.version.id }, data }), {
        sqlState: '23001',
        meldung: 'Zugeordneter GwG-Beweisinhalt ist unveraenderlich',
      });
    }
    expect(await versions(doc.id)).toEqual([doc.version]);

    await owner.documentVersion.update({ where: { id: doc.version.id }, data: copy });
    expect(await versions(doc.id)).toEqual([{ ...doc.version, ...copy }]);

    // Während einer Vernichtung ist auch die geschützte Kopie gesperrt.
    const claimed = await evidence('Nachweis in Vernichtung');
    await owner.document.update({
      where: { id: claimed.id },
      data: { gwgDestructionRequestedAt: new Date() },
    });
    await dbAbgewiesen(
      owner.documentVersion.update({ where: { id: claimed.version.id }, data: copy }),
      { sqlState: '23001', meldung: 'GwG-Dokument befindet sich in Vernichtung' },
    );
  });

  it('sichert auch die Datei eines abgegebenen Formularstands', async () => {
    const doc = await document('Formularanlage');
    // Ein Formularstand bindet nur Fassungen mit eigener Objektversion.
    await owner.documentVersion.update({
      where: { id: doc.version.id },
      data: { storageVersionId: 'allgemein-v1' },
    });
    const template = await owner.formTemplate.create({
      data: { tenantId, name: `Formular ${randomUUID()}`, createdByStaff: staffId },
    });
    const submission = await owner.formSubmission.create({
      data: {
        tenantId,
        clientId: openClient,
        templateId: template.id,
        name: 'Formular',
        createdByStaff: staffId,
      },
    });
    const contact = await owner.clientContact.create({
      data: {
        tenantId,
        clientId: openClient,
        email: `anna-${randomUUID()}@example.test`,
        fullName: 'Anna Muster',
      },
    });
    const submittedAt = new Date();
    const answers = { file: { documentId: doc.id, fileName: 'anlage.pdf' } };
    await owner.document.update({
      where: { id: doc.id },
      data: { formSubmissionId: submission.id, formFieldKey: 'file' },
    });
    await owner.formSubmission.update({
      where: { id: submission.id },
      data: { answers, status: 'SUBMITTED', submittedAt, submittedByContact: contact.id },
    });
    const revision = await owner.formSubmissionRevision.create({
      data: {
        tenantId,
        submissionId: submission.id,
        sequence: 1,
        schemaSnapshot: submission.schemaSnapshot ?? {},
        answers,
        submittedAt,
        submittedByContact: contact.id,
        capturedByStaff: staffId,
        files: {
          create: {
            fieldKey: 'file',
            documentVersionId: doc.version.id,
            sha256: Buffer.from(doc.version.sha256).toString('hex'),
          },
        },
      },
      include: { files: true },
    });
    await seedVersion(doc.id, 2, {});

    await expect(retagEinzeln(staff, doc.id, { documentTypeId: invoiceType })).resolves.toEqual({
      ok: true,
      changed: true,
      clientId: openClient,
    });

    expect((await versions(doc.id)).map((version) => version.immutable)).toEqual([true, true]);
    expect(
      await owner.formSubmissionRevisionFile.findMany({ where: { revisionId: revision.id } }),
    ).toEqual(revision.files);
    expect(store.deleted[0]).toEqual([
      'version',
      'general',
      doc.version.storageKey,
      'allgemein-v1',
    ]);
  });

  it('lehnt ab, solange der Upload einer älteren Fassung offen ist', async () => {
    const doc = await document('Ältere Fassung offen', { scanStatus: 'PENDING', later: [{}] });

    await expect(retagEinzeln(staff, doc.id, { documentTypeId: invoiceType })).resolves.toEqual({
      ok: false,
      error: 'Upload oder Virenprüfung einer Version ist noch nicht abgeschlossen.',
    });
    expect(store.prepared).toEqual([]);
    expect(await versions(doc.id)).toEqual([doc.version, ...doc.later]);
  });

  it('verlängert bei längerer Frist auch den Löschschutz der bestehenden Fassungen', async () => {
    const doc = await document('Vertrag mit Vorgänger', {
      typeId: contractType,
      classification: 'GOBD_CONTRACT',
      immutable: true,
      later: [{ immutable: true, mimeType: 'image/tiff' }, { immutable: true }],
    });
    await owner.document.update({ where: { id: doc.id }, data: { mimeType: 'image/jpeg' } });

    await expect(retagEinzeln(staff, doc.id, { documentTypeId: taxType })).resolves.toMatchObject({
      ok: true,
      changed: true,
    });

    const retainUntil = new Date(Date.UTC(2037, 0, 1));
    expect(store.extended).toEqual(
      [doc.version, ...doc.later].map((version) => ({
        versionId: version.storageVersionId,
        retainUntil,
      })),
    );
    const stored = await versions(doc.id);
    expect(stored.slice(0, 3)).toEqual([doc.version, ...doc.later]);
    // M65: Die angehängte Fassung trägt den Typ ihrer Quelle, hier den des Dokuments.
    expect(stored[3]).toMatchObject({ versionNo: 4, immutable: true, mimeType: 'image/jpeg' });
    expect(await owner.document.findUnique({ where: { id: doc.id } })).toMatchObject({
      retentionUntil: retainUntil,
    });
  });

  it('übernimmt die längere Frist nicht, wenn sich der Löschschutz nicht verlängern lässt', async () => {
    const doc = await document('Vertrag ohne Verlängerung', {
      typeId: contractType,
      classification: 'GOBD_CONTRACT',
      immutable: true,
    });
    store.extendFails = true;

    await expect(retagEinzeln(staff, doc.id, { documentTypeId: taxType })).resolves.toEqual({
      ok: false,
      error: 'Der Löschschutz älterer Versionen ließ sich nicht verlängern — Retag abgebrochen.',
    });

    expect(await versions(doc.id)).toEqual([doc.version]);
    expect(await owner.document.findUnique({ where: { id: doc.id } })).toMatchObject({
      documentTypeId: contractType,
      retentionUntil: null,
    });
    expect(await audits([doc.id])).toEqual([]);
  });

  it('erkennt die Änderung einer älteren Fassung nach dem Object-Write', async () => {
    const doc = await document('Ältere Fassung ändert sich', { later: [{}] });
    store.duringPut = async () => {
      await owner.documentVersion.update({
        where: { id: doc.version.id },
        data: { scanStatus: 'INFECTED' },
      });
    };

    await expect(retagEinzeln(staff, doc.id, { documentTypeId: invoiceType })).resolves.toEqual({
      ok: false,
      error: VERSION_DRIFT,
    });
    expect((await versions(doc.id)).map((version) => version.immutable)).toEqual([false, false]);
    expect(store.deleted).toEqual([]);
  });

  it('hängt bei einer geschützten Version eine neue an (GoBD 6 → 10 Jahre)', async () => {
    const doc = await document('Vertrag', {
      typeId: contractType,
      classification: 'GOBD_CONTRACT',
      immutable: true,
    });

    const result = await retagEinzeln(staff, doc.id, { documentTypeId: taxType });

    expect(result).toEqual({ ok: true, changed: true, clientId: openClient });
    const [first, second] = await versions(doc.id);
    // DOC-VERSION-IMMUTABILITY-001: die geschützte Version bleibt unverändert.
    expect(first).toEqual(doc.version);
    expect(second).toMatchObject({
      versionNo: 2,
      storageBucket: 'gobd',
      immutable: true,
      scanStatus: 'CLEAN',
      createdById: staffId,
    });
    expect(await journal(second!.storageKey)).toEqual([
      expect.objectContaining({ resolution: 'REFERENCED', intent: true }),
    ]);
    expect(await audits([doc.id])).toEqual([
      expect.objectContaining({
        after: expect.objectContaining({
          classification: 'GOBD_TAX',
          retentionYears: 10,
          appendedVersion: true,
        }),
      }),
    ]);
    expect(store.deleted).toEqual([]);
  });

  it('DOC-RETENTION-CLASS-001: verkürzt beim Retag kein von einer späteren Version angehobenes Aufbewahrungsende', async () => {
    // CVP-Nachprüfung 20.11.2026, Befund 1: Anlage 2020, eine zweite geschützte
    // Version (2026, sechs Jahre) hat das Aufbewahrungsende auf 2033 gehoben.
    // Der Retag auf acht Jahre ankert an der Anlage und ergäbe 2029.
    const doc = await document('Vertrag 2020', {
      typeId: contractType,
      classification: 'GOBD_CONTRACT',
      immutable: true,
    });
    const angehoben = new Date('2033-01-01T00:00:00.000Z');
    await owner.document.update({
      where: { id: doc.id },
      data: { createdAt: new Date('2020-02-10T09:00:00.000Z'), retentionUntil: angehoben },
    });
    await owner.documentVersion.create({
      data: {
        documentId: doc.id,
        versionNo: 2,
        storageBucket: 'gobd',
        storageKey: `tenants/${tenantId}/gobd/${doc.id}-v2.bin`,
        storageVersionId: `seed-version-${randomUUID()}`,
        sha256: createHash('sha256').update('Vertrag 2026').digest(),
        sizeBytes: 12n,
        immutable: true,
        scanStatus: 'CLEAN',
        scanCompletedAt: new Date(),
        createdById: staffId,
      },
    });

    const result = await retagEinzeln(staff, doc.id, { documentTypeId: invoiceType });

    expect(result).toEqual({ ok: true, changed: true, clientId: openClient });
    expect(store.prepared).toEqual([
      expect.objectContaining({
        retentionYears: 8,
        retentionAnchor: new Date('2020-02-10T09:00:00.000Z'),
      }),
    ]);
    // Die neue Version trägt 2029; das Dokument behält das spätere Ende.
    expect(
      await owner.document.findUnique({
        where: { id: doc.id },
        select: { classification: true, documentTypeId: true, retentionUntil: true },
      }),
    ).toEqual({
      classification: 'GOBD_INVOICE',
      documentTypeId: invoiceType,
      retentionUntil: angehoben,
    });
    expect((await versions(doc.id)).map((v) => v.versionNo)).toEqual([1, 2, 3]);
  });

  it('erkennt eine neue Version nach dem Object-Write: kein Commit, die Absicht bleibt offen', async () => {
    const doc = await document('Paralleler Upload');
    const openBefore = await owner.storageOrphan.findMany({
      where: { tenantId, cleanedAt: null },
      select: { id: true },
    });
    let parallelKey = '';
    store.duringPut = async () => {
      // Ein paralleler Upload legt zwischen Vorprüfung und Commit Version 2 an.
      parallelKey = `tenants/${tenantId}/none/${doc.id}-v2.bin`;
      await owner.documentVersion.create({
        data: {
          documentId: doc.id,
          versionNo: 2,
          storageBucket: 'general',
          storageKey: parallelKey,
          sha256: createHash('sha256').update('v2').digest(),
          sizeBytes: 2n,
          immutable: false,
          scanStatus: 'CLEAN',
          scanCompletedAt: new Date(),
          createdById: staffId,
        },
      });
    };

    const result = await retagEinzeln(staff, doc.id, { documentTypeId: invoiceType });

    expect(result).toEqual({ ok: false, error: VERSION_DRIFT });
    expect(
      await owner.document.findUnique({
        where: { id: doc.id },
        select: { classification: true, documentTypeId: true },
      }),
    ).toEqual({ classification: 'GENERAL', documentTypeId: generalType });
    const stored = await versions(doc.id);
    expect(stored.map((version) => version.storageKey)).toEqual([
      doc.version.storageKey,
      parallelKey,
    ]);
    // Die journalisierte Absicht bleibt mit gebundener Objektversion offen; der
    // Cleanup-Worker räumt das geschützte Objekt nach der Sicherheitsfrist auf.
    const open = await owner.storageOrphan.findMany({
      where: {
        tenantId,
        source: 'staff.document.retag',
        cleanedAt: null,
        id: { notIn: openBefore.map((row) => row.id) },
      },
    });
    expect(open).toEqual([
      expect.objectContaining({
        intent: true,
        resolution: null,
        storageVersionId: expect.stringMatching(/^object-version-/),
        failure: VERSION_DRIFT,
      }),
    ]);
    expect(await audits([doc.id])).toEqual([]);
    expect(store.deleted).toEqual([]);
  });

  it('verarbeitet eine gemischte Auswahl mit denselben Schritten wie die Einzel-Action', async () => {
    const restore = await document('Beleg zur Höherstufung');
    const unchanged = await document('Schon Rechnung', {
      typeId: invoiceType,
      classification: 'GOBD_INVOICE',
      immutable: true,
    });
    const shorter = await document('Steuerbescheid', {
      typeId: taxType,
      classification: 'GOBD_TAX',
      immutable: true,
    });
    const secret = await document('Vertraulich', { clientId: secretClient });
    const metadata = await document('Eingangsrechnung', {
      typeId: customInvoiceType,
      classification: 'GOBD_TAX',
      immutable: true,
      clientId: null,
    });

    const result = await retagDocuments(
      staff,
      [restore.id, unchanged.id, shorter.id, secret.id, metadata.id],
      { documentTypeId: invoiceType },
      { startedAt: Date.now() },
    );

    expect(result).toEqual({
      ok: true,
      // Re-Store, unverändert (Ziel-Typ schon gesetzt), Metadatenänderung.
      done: 3,
      rejected: expect.arrayContaining([
        { id: shorter.id, error: expect.stringContaining('Kürzere Aufbewahrungsfrist') },
        { id: secret.id, error: NOT_FOUND },
      ]),
      pending: [],
      // Erst der Metadaten-Block, dann die Re-Stores.
      changedClients: [null, openClient],
    });
    expect(result.ok && result.rejected).toHaveLength(2);
    // Ziel, Stand der Auswahl, Metadaten-Block, Re-Store (Vorprüfung + Commit).
    expect(fixture.state.transactions).toBe(5);
    expect(
      (await audits([restore.id, unchanged.id, shorter.id, secret.id, metadata.id])).map(
        (row) => [row.resourceId, (row.after as { reStored: boolean }).reStored] as const,
      ),
    ).toEqual([
      [metadata.id, false],
      [restore.id, true],
    ]);
    expect(await versions(metadata.id)).toEqual([metadata.version]);
    expect(
      await owner.document.findUnique({
        where: { id: metadata.id },
        select: { classification: true, documentTypeId: true },
      }),
    ).toEqual({ classification: 'GOBD_INVOICE', documentTypeId: invoiceType });
    await expectIntactChainTail();
  });

  it('meldet einen unbekannten Ziel-Typ vor jeder Dokumentverarbeitung', async () => {
    const doc = await document('Beliebig');
    await expect(
      retagDocuments(staff, [doc.id], { documentTypeId: randomUUID() }, { startedAt: Date.now() }),
    ).resolves.toEqual({ ok: false, error: 'Datei-Typ nicht gefunden.' });
    expect(fixture.state.transactions).toBe(1);
  });
});
