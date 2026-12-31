// Fachkatalog: RISK-CONFIDENTIAL-ANALYSIS-001, GWG-RETENTION-DESTRUCTION-001
// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Ordner löschen durch eine Person, der die Datenbank einen Teil der Dokumente
// verbirgt: Auch diese Dokumente wandern in den übergeordneten Ordner. Die Action
// läuft als taxtronik_app; ersetzt werden nur Sitzung, Cache und Log.
import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import {
  createInboxClient,
  createInboxDbFixture,
  createInboxStaff,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';

const h = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});

import { prisma, withTenantContext } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { deleteFolderAction } from '../folder-actions';

const VERBORGEN = [
  'vertrauliche Subsumtion',
  'Lohnunterlage',
  'Mandatsübergabe',
  'Mandatsübergabe mit ungültiger Quelle',
] as const;
type Verborgen = (typeof VERBORGEN)[number];

dbSuite('Ordner mit verborgenen Dokumenten löschen', () => {
  let f: InboxDbFixture;
  let mitarbeiterId: string;
  let offboardingId: string;

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    f = await createInboxDbFixture(owner);
    mitarbeiterId = await createInboxStaff(owner, f.tenantId, {
      role: 'EMPLOYEE',
      fullName: 'Max Beispiel',
    });
    ({ id: offboardingId } = await owner.mandateOffboarding.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        endDate: new Date('2026-12-31T00:00:00.000Z'),
        sourceHash: randomUUID(),
        sourceSnapshot: {},
        handoverNote: '',
        retentionNote: '',
        createdBy: f.adminId,
        recipient: 'Nachfolgekanzlei Muster',
      },
      select: { id: true },
    }));
  });
  beforeEach(() => {
    h.session = staffSessionOf(f.tenantId, mitarbeiterId, 'EMPLOYEE');
  });

  const folder = async (name: string, parentId: string | null = null, clientId = f.clientId) =>
    (
      await owner.documentFolder.create({
        data: { tenantId: f.tenantId, clientId, parentId, name: `${name} ${randomUUID()}` },
        select: { id: true },
      })
    ).id;

  async function dokument(
    folderId: string,
    data: { analysisId?: string; lohn?: boolean; intern?: boolean; clientId?: string } = {},
  ) {
    const clientId = data.clientId ?? f.clientId;
    const { id } = await owner.document.create({
      data: {
        tenantId: f.tenantId,
        clientId,
        folderId,
        title: `Beleg ${randomUUID()}`,
        classification: data.lohn ? 'PERSONNEL' : data.intern ? 'STAFF_PRIVATE' : 'GENERAL',
        requiresPayrollAccess: data.lohn ?? false,
        analysisId: data.analysisId ?? null,
        mimeType: 'application/pdf',
      },
      select: { id: true },
    });
    const sha256 = Buffer.alloc(32, 7);
    const version = await owner.documentVersion.create({
      data: {
        documentId: id,
        versionNo: 1,
        storageBucket: 'general',
        storageKey: `tenants/${f.tenantId}/none/${id}`,
        sha256,
        sizeBytes: 1n,
        immutable: false,
        scanStatus: 'CLEAN',
        scanCompletedAt: new Date(),
        createdById: f.adminId,
      },
      select: { id: true },
    });
    return { id, versionId: version.id, outputHash: sha256.toString('hex') };
  }

  async function uebergabe(folderId: string, quellenGueltig: boolean) {
    const ziel = await dokument(folderId, { intern: true });
    const { id } = await owner.mandateArtifact.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        offboardingId,
        sourceKey: `folder:${randomUUID()}`,
        sourceHash: randomUUID(),
        generatorVersion: 'test/1',
        manifest: {
          snapshot: { documents: quellenGueltig ? [] : [{ versionId: ziel.versionId }] },
        },
        kind: 'OFFBOARDING',
        groupKey: randomUUID(),
        classification: 'STAFF_PRIVATE',
        createdBy: f.adminId,
      },
      select: { id: true },
    });
    await owner.$executeRaw`
      UPDATE mandate_artifact
         SET status = 'PENDING', document_id = ${ziel.id}::uuid,
             document_version_id = ${ziel.versionId}::uuid, output_hash = ${ziel.outputHash}
       WHERE id = ${id}::uuid`;
    return ziel.id;
  }

  async function verborgen(art: Verborgen, folderId: string): Promise<string> {
    if (art === 'Lohnunterlage') return (await dokument(folderId, { lohn: true })).id;
    if (art === 'vertrauliche Subsumtion') {
      const { id: analysisId } = await owner.riskAnalysis.create({
        data: {
          tenantId: f.tenantId,
          clientId: f.clientId,
          vertraulich: true,
          sourceText: 'Der Sachverhalt.',
          textHash: 'hash',
          katalogVersion: 'test',
          engineVersion: 'test',
          createdById: f.adminId,
        },
        select: { id: true },
      });
      return (await dokument(folderId, { analysisId })).id;
    }
    return uebergabe(folderId, art === 'Mandatsübergabe');
  }

  /** Was die angemeldete Person im Ordner sieht. */
  const sichtbar = async (folderId: string, actorId = mitarbeiterId) =>
    (
      await withTenantContext({ tenantId: f.tenantId, actorId, actorType: 'STAFF' }, (tx) =>
        tx.document.findMany({ where: { folderId }, select: { id: true } }),
      )
    ).map((d) => d.id);
  const ordnerVon = async (id: string) =>
    (await owner.document.findUniqueOrThrow({ where: { id }, select: { folderId: true } }))
      .folderId;
  const protokoll = async (folderId: string) =>
    owner.auditLog.findFirstOrThrow({
      where: { tenantId: f.tenantId, resourceId: folderId, action: 'document_folder.delete' },
      select: { before: true, after: true },
    });

  it.each(VERBORGEN)(
    'hängt ein verborgenes Dokument mit um und verrät es nicht: %s',
    async (art) => {
      const eltern = await folder('Eltern');
      const kind = await folder('Kind', eltern);
      const offen = (await dokument(kind)).id;
      const geheim = await verborgen(art, kind);
      expect(await sichtbar(kind)).toEqual([offen]);

      expect(await deleteFolderAction({ folderId: kind })).toEqual({ ok: true });

      expect(await ordnerVon(offen)).toBe(eltern);
      expect(await ordnerVon(geheim)).toBe(eltern);
      // Weder die Liste noch das Protokoll nennt das verborgene Dokument.
      expect(await sichtbar(eltern)).toEqual([offen]);
      const eintrag = await protokoll(kind);
      expect(eintrag.after).toEqual({ reparentedTo: eltern });
      expect(JSON.stringify(eintrag)).not.toContain(geheim);
      expect(Object.keys(eintrag.before as object).sort()).toEqual([
        'clientId',
        'name',
        'parentId',
      ]);
    },
  );

  it('legt den Inhalt eines Ordners der obersten Ebene ohne Ordner ab', async () => {
    const oben = await folder('Oben');
    const geheim = await verborgen('Lohnunterlage', oben);
    expect(await sichtbar(oben)).toEqual([]);

    expect(await deleteFolderAction({ folderId: oben })).toEqual({ ok: true });

    expect(await ordnerVon(geheim)).toBeNull();
    expect((await protokoll(oben)).after).toEqual({ reparentedTo: null });
  });

  it('löscht auch einen Ordner mit einem vernichteten GwG-Beleg', async () => {
    const eltern = await folder('Eltern');
    const kind = await folder('Kind', eltern);
    const { id } = await dokument(kind);
    await ohneSchutztrigger((tx) =>
      tx.document.update({
        where: { id },
        data: {
          classification: 'GWG_EVIDENCE',
          title: 'VERNICHTET',
          deletedAt: new Date(),
          gwgDestroyedAt: new Date(),
        },
      }),
    );

    expect(await deleteFolderAction({ folderId: kind })).toEqual({ ok: true });

    expect(await ordnerVon(id)).toBe(eltern);
  });

  it('bricht nicht, wenn der übergeordnete Ordner oder der Mandant mitgelöscht wird', async () => {
    const eltern = await folder('Eltern');
    const kind = await folder('Kind', eltern);
    const { id } = await dokument(kind);
    await owner.documentFolder.delete({ where: { id: eltern } });
    expect(await owner.documentFolder.count({ where: { id: kind } })).toBe(0);
    expect(await ordnerVon(id)).toBeNull();

    const { clientId } = await createInboxClient(owner, f.tenantId, f.adminId, 'Muster GmbH');
    const fremd = await folder('Kind', await folder('Eltern', null, clientId), clientId);
    await owner.documentFolder.deleteMany({ where: { clientId } });
    expect(await owner.documentFolder.count({ where: { id: fremd } })).toBe(0);
  });

  it('hat keinen Unterordner eines anderen Bereichs, den das Löschen mitnähme', async () => {
    const { clientId: anderer } = await createInboxClient(
      owner,
      f.tenantId,
      f.adminId,
      'Beispiel GmbH',
    );
    const eltern = await folder('Eltern');
    const kind = await folder('Kind', null, anderer);
    // Fehlender und fremder übergeordneter Ordner klingen gleich.
    const keiner = {
      sqlState: '23514',
      meldung: 'document_folder: kein übergeordneter Ordner in diesem Bereich',
    };
    await dbAbgewiesen(folder('Kind', eltern, anderer), keiner);
    await dbAbgewiesen(folder('Kind', randomUUID(), anderer), keiner);
    const aendern = (data: { parentId?: string; clientId?: string | null }) =>
      owner.documentFolder.update({ where: { id: kind }, data });
    await dbAbgewiesen(aendern({ parentId: eltern }), keiner);
    for (const clientId of [f.clientId, null]) {
      await dbAbgewiesen(aendern({ clientId }), {
        sqlState: '23514',
        meldung: 'document_folder: Ein Ordner wechselt seinen Bereich nicht',
      });
    }
  });
});
