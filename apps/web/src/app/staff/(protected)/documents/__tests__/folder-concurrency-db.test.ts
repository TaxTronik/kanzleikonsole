// Fachkatalog: ACCESS-TENANT-RLS-001, AUDIT-HASH-CHAIN-001
//
// Gleichzeitige Änderungen am Ordnerbaum gegen echtes PostgreSQL als
// taxtronik_app. Jeder Fall hält die erste Aktion unmittelbar vor ihrem
// Audit-Eintrag an (alle Writes sind erfolgt, der Commit steht aus), startet die
// zweite, bis sie fertig ist oder auf eine Sperre wartet, und lässt dann beide zu
// Ende laufen. Ersetzt werden nur Sitzung, Cache und Log.
import { createHash, randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertLoopbackDatabase,
  createInboxDbFixture,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';

const enabled = process.env.DOCUMENT_FOLDER_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'DOCUMENT_FOLDER_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) assertLoopbackDatabase('DOCUMENT_FOLDER_DB_TEST');

const h = vi.hoisted(() => ({
  session: null as unknown,
  /** Hält die nächste Aktion vor ihrem Audit-Eintrag an. */
  beforeAudit: null as null | (() => Promise<void>),
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  const service = new EvidenceService(new LocalTimestampAdapter());
  const record: typeof service.record = async (tx, event) => {
    const pause = h.beforeAudit;
    h.beforeAudit = null;
    await pause?.();
    return service.record(tx, event);
  };
  return { evidenceService: { record } };
});

import { prisma, prismaOwner as owner, withTenantContext } from '@taxtronik/db';
import { lockUploadFolderTx } from '@/server/documents/folder-lock';
import { ensureGwgPersonFolderTx } from '@/server/gwg-onboarding/document-folders';
import {
  createFolderAction,
  deleteFolderAction,
  moveDocumentItemsAction,
  renameFolderAction,
  setDocumentFolderAction,
} from '../folder-actions';

function gate() {
  let open = () => {};
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

(enabled ? describe : describe.skip)('Gleichzeitige Änderungen am Ordnerbaum', () => {
  let f: InboxDbFixture;

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    f = await createInboxDbFixture(owner);
  });
  beforeEach(() => {
    h.session = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
    h.beforeAudit = null;
  });

  const folder = async (name: string, parentId: string | null = null) =>
    (
      await owner.documentFolder.create({
        data: { tenantId: f.tenantId, clientId: f.clientId, parentId, name },
        select: { id: true },
      })
    ).id;
  /** Eigener Teilbaum je Fall; Namen sind je Ebene eindeutig. */
  const root = () => folder(`Fall ${randomUUID()}`);
  const documentData = (folderId: string | null) => ({
    tenantId: f.tenantId,
    clientId: f.clientId,
    folderId,
    title: 'Beleg',
    classification: 'GENERAL' as const,
    mimeType: 'application/pdf',
    versions: {
      create: {
        versionNo: 1,
        storageBucket: 'general',
        storageKey: `tenants/${f.tenantId}/${randomUUID()}`,
        sha256: createHash('sha256').update('x').digest(),
        sizeBytes: 1n,
        scanStatus: 'CLEAN' as const,
        scanCompletedAt: new Date(),
        createdById: f.adminId,
      },
    },
  });
  const move = (folderId: string, targetFolderId: string | null) =>
    moveDocumentItemsAction({ documentIds: [], folderIds: [folderId], targetFolderId });
  const parentOf = async (id: string) =>
    owner.documentFolder.findUnique({ where: { id }, select: { parentId: true } });

  /** Wartet, bis die zweite Aktion fertig ist oder in der Datenbank auf eine Sperre wartet. */
  async function settledOrWaiting(second: Promise<unknown>): Promise<'fertig' | 'wartet'> {
    let done = false;
    const finish = () => {
      done = true;
    };
    second.then(finish, finish);
    for (let attempt = 0; attempt < 400; attempt++) {
      if (done) return 'fertig';
      const [row] = await owner.$queryRaw<Array<{ waiting: boolean }>>`
        SELECT EXISTS(
          SELECT 1 FROM pg_stat_activity
           WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0
        ) AS waiting`;
      if (row?.waiting) return 'wartet';
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('Die zweite Aktion kommt weder zum Ende noch zum Warten.');
  }

  /** Erste Aktion bis kurz vor den Commit, dann die zweite, dann beide zu Ende. */
  async function interleave<A, B>(first: () => Promise<A>, second: () => Promise<B>) {
    const reached = gate();
    const release = gate();
    h.beforeAudit = async () => {
      reached.open();
      await release.promise;
    };
    const a = first();
    await reached.promise;
    const b = second();
    const state = await settledOrWaiting(b);
    release.open();
    return { a: await a, b: await b, state };
  }

  it('A nach B1 und zugleich B nach A1: kein Zyklus, der zweite wird abgewiesen', async () => {
    const top = await root();
    const [a, b] = [await folder('A', top), await folder('B', top)];
    const [a1, b1] = [await folder('A1', a), await folder('B1', b)];

    const result = await interleave(
      () => move(a, b1),
      () => move(b, a1),
    );

    expect(result).toEqual({
      a: { ok: true, done: 1, rejected: [] },
      b: {
        ok: false,
        done: 0,
        rejected: [{ id: b, error: 'Zielordner liegt im eigenen Unterbaum.' }],
      },
      state: 'wartet',
    });
    expect(await parentOf(a)).toEqual({ parentId: b1 });
    expect(await parentOf(b)).toEqual({ parentId: top });
  });

  it('Zielordner wird während des Verschiebens gelöscht: Ordner und Unterordner bleiben', async () => {
    const top = await root();
    const target = await folder('Ziel', top);
    const moved = await folder('M', top);
    const child = await folder('M1', moved);

    const result = await interleave(
      () => move(moved, target),
      () => deleteFolderAction({ folderId: target }),
    );

    expect(result).toMatchObject({ a: { ok: true }, b: { ok: true } });
    expect(await parentOf(target)).toBeNull();
    expect(await parentOf(moved)).toEqual({ parentId: top });
    expect(await parentOf(child)).toEqual({ parentId: moved });
  });

  it('Verschieben in einen Ordner, der gerade gelöscht wird, wird abgewiesen', async () => {
    const top = await root();
    const target = await folder('Ziel', top);
    const moved = await folder('M', top);

    const result = await interleave(
      () => deleteFolderAction({ folderId: target }),
      () => move(moved, target),
    );

    expect(result).toMatchObject({
      a: { ok: true },
      b: { ok: false, rejected: [{ id: moved, error: 'Zielordner nicht gefunden.' }] },
    });
    expect(await parentOf(moved)).toEqual({ parentId: top });
  });

  it('ein parallel angelegter Unterordner überlebt das Löschen seines Ordners', async () => {
    const top = await root();
    const parent = await folder('P', top);

    const result = await interleave(
      () => createFolderAction({ clientId: f.clientId, parentId: parent, name: 'Neu' }),
      () => deleteFolderAction({ folderId: parent }),
    );

    expect(result).toMatchObject({ a: { ok: true }, b: { ok: true } });
    expect(await parentOf(result.a.folderId!)).toEqual({ parentId: top });
  });

  it('Anlegen, Umbenennen und Zuordnen erkennen einen gerade gelöschten Ordner', async () => {
    const top = await root();
    const document = await owner.document.create({ data: documentData(top) });
    const cases = [
      [
        (id: string) => createFolderAction({ clientId: f.clientId, parentId: id, name: 'Neu' }),
        'Übergeordneter Ordner nicht gefunden.',
      ],
      [
        (id: string) => renameFolderAction({ folderId: id, name: 'Anders' }),
        'Ordner nicht gefunden.',
      ],
      [
        (id: string) => setDocumentFolderAction({ documentId: document.id, folderId: id }),
        'Ordner nicht gefunden.',
      ],
    ] as const;
    for (const [second, error] of cases) {
      const gone = await folder('Weg', top);
      const result = await interleave(
        () => deleteFolderAction({ folderId: gone }),
        () => second(gone),
      );
      expect(result).toMatchObject({ a: { ok: true }, b: { ok: false, error } });
    }
    expect(await owner.document.findUnique({ where: { id: document.id } })).toMatchObject({
      folderId: top,
    });
  });

  const context = () => ({
    tenantId: f.tenantId,
    actorId: f.adminId,
    actorType: 'STAFF' as const,
  });

  it('ein offener Upload und eine GwG-Ablage wandern beim Löschen in den übergeordneten Ordner', async () => {
    const top = await root();
    const doomed = await folder('Eingang', top);
    const reached = gate();
    const release = gate();
    const upload = withTenantContext(context(), async (tx) => {
      const folderId = await lockUploadFolderTx(tx, {
        tenantId: f.tenantId,
        folderId: doomed,
        clientId: f.clientId,
      });
      const document = await tx.document.create({ data: documentData(folderId) });
      const person = await ensureGwgPersonFolderTx(tx, {
        tenantId: f.tenantId,
        clientId: f.clientId,
        rootFolderId: doomed,
        personName: 'Anna Muster',
        createdByStaff: f.adminId,
      });
      reached.open();
      await release.promise;
      return { documentId: document.id, person };
    });
    await reached.promise;
    const deletion = deleteFolderAction({ folderId: doomed });
    expect(await settledOrWaiting(deletion)).toBe('wartet');
    release.open();
    const { documentId, person } = await upload;

    expect(await deletion).toMatchObject({ ok: true });
    expect(await owner.document.findUnique({ where: { id: documentId } })).toMatchObject({
      folderId: top,
    });
    expect(await parentOf(person)).toEqual({ parentId: top });
  });

  // Vollprüfung 2026-12-21 (M105, Folgefund): „_“ ist in der Suche der Datenbank ein
  // Platzhalter; der Ausweis landete im Ordner einer anderen Person.
  it('legt eine GwG-Ablage nur in den wörtlich gleichnamigen Personenordner', async () => {
    const rootFolderId = await root();
    const other = await folder('Anna-Muster', rootFolderId);
    const ablage = (personName: string) =>
      withTenantContext({ tenantId: f.tenantId, actorId: f.adminId, actorType: 'STAFF' }, (tx) =>
        ensureGwgPersonFolderTx(tx, {
          tenantId: f.tenantId,
          clientId: f.clientId,
          rootFolderId,
          personName,
          createdByStaff: f.adminId,
        }),
      );
    const own = await ablage('Anna_Muster');
    expect(own).not.toBe(other);
    expect(await ablage('anna_muster')).toBe(own);
  });

  it('ein Upload in einen gerade gelöschten oder fremden Ordner landet ohne Ordner', async () => {
    const doomed = await folder('Weg', await root());
    const lock = (folderId: string, clientId: string | null) =>
      withTenantContext(context(), (tx) =>
        lockUploadFolderTx(tx, { tenantId: f.tenantId, folderId, clientId }),
      );
    expect(await lock(doomed, f.clientId)).toBe(doomed);
    expect(await lock(doomed, null)).toBeNull();

    const result = await interleave(
      () => deleteFolderAction({ folderId: doomed }),
      () => lock(doomed, f.clientId),
    );
    expect(result).toMatchObject({ a: { ok: true }, b: null, state: 'wartet' });
  });
});
