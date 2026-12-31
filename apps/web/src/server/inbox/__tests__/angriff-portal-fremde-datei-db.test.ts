// Fachkatalog: PORTAL-INBOX-SUBMISSION-001, DOC-PORTAL-SHARING-001, ACCESS-TENANT-RLS-001
// =============================================================================
// Ein übernommener Portalprozess reicht eine Datei der Kanzlei als eigene Anlage ein.
//
// Er nennt Speicherort, Größe und SHA-256 seiner Anlage selbst. Zeigt der Ort in die Ablage
// des Personals, liest die Kanzlei beim Übernehmen von dort, wo das Portal nichts lesen darf,
// und gibt die Kopie dem Mandanten frei. SeaweedFS fasst doppelte Schrägstriche zusammen; die
// Prüfung der Datenbank vergleicht Zeichen für Zeichen.
// =============================================================================
import { imPortalprozess } from '@taxtronik/db/testing/zwei-prozesse';
import { createHash, randomUUID } from 'node:crypto';
import { beforeAll, expect, it, vi } from 'vitest';
import { withTenantContext } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { erwarteDbFehler } from '@taxtronik/db/testing/db-fehler';
import { dbSuite } from '@taxtronik/db/testing/db-suite';

const h = vi.hoisted(() => ({ session: null as unknown }));

vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@taxtronik/storage', async (importOriginal) => {
  const speicher = await import('./inbox-memory-storage');
  return {
    ...(await importOriginal<typeof import('@taxtronik/storage')>()),
    ...speicher,
    // Wie SeaweedFS 4.54: GetObject trifft auch die Schreibweise mit doppeltem Schrägstrich.
    fetchVerifiedObjectBytes: (ref: { bucket: string; key: string }) =>
      speicher.fetchVerifiedObjectBytes({ ...ref, key: ref.key.replace(/\/{2,}/g, '/') }),
  };
});

import { acceptInboxAttachmentAction } from '@/app/staff/(protected)/inbox/actions';
import { createPortalInboxThreadTx, createPortalInboxUploadBatchTx } from '../portal-mutations';
import { createInboxDbFixture, staffSessionOf, type InboxDbFixture } from './inbox-db-fixture';
import { memoryStorage } from './inbox-memory-storage';

dbSuite('Mandantenpost: Anlage mit dem Speicherort einer Kanzleidatei', () => {
  let f: InboxDbFixture;
  beforeAll(async () => {
    f = await createInboxDbFixture(owner);
    h.session = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
  });

  it('gibt dem Mandanten keine interne Datei frei', async () => {
    const intern = Buffer.from(`%PDF-1.7 interner Vermerk ${randomUUID()}`);
    const sha256 = new Uint8Array(createHash('sha256').update(intern).digest());
    const datei = `none/2026/12/${randomUUID()}.bin`;
    memoryStorage.objects.set(`staff-private/tenants/${f.tenantId}/${datei}`, {
      bytes: intern,
      versionId: null,
    });
    await owner.document.create({
      data: {
        tenantId: f.tenantId,
        title: 'Interner Vermerk',
        classification: 'STAFF_PRIVATE',
        mimeType: 'application/pdf',
        versions: {
          create: {
            versionNo: 1,
            storageBucket: 'staff-private',
            storageKey: `tenants/${f.tenantId}/${datei}`,
            sha256,
            sizeBytes: BigInt(intern.length),
            createdById: f.adminId,
          },
        },
      },
    });
    const { id: documentTypeId } = await owner.documentType.create({
      data: { tenantId: f.tenantId, name: 'Sonstiger Beleg', tier: 'GOBD', retentionYears: 8 },
    });

    const kontakt = { tenantId: f.tenantId, clientId: f.clientId, contactId: f.contactId };
    const kontext = {
      tenantId: f.tenantId,
      actorId: f.contactId,
      actorType: 'CLIENT_CONTACT' as const,
    };
    const attachmentId = await imPortalprozess(() =>
      withTenantContext(kontext, async (tx) => {
        const batch = await createPortalInboxUploadBatchTx(tx, kontakt, { purpose: 'NEW_THREAD' });
        const [anlage] = await tx.$queryRaw<[{ id: string }]>`
          INSERT INTO public.portal_inbox_attachment (tenant_id, client_id, batch_id, original_name,
            mime_type, storage_bucket, storage_key, sha256, size_bytes, position, updated_at)
          VALUES (${f.tenantId}::uuid, ${f.clientId}::uuid, ${batch.id}::uuid, 'beleg.pdf',
            'application/pdf', 'staff-private', ${`tenants/${f.tenantId}//${datei}`}, ${sha256},
            ${intern.length}, 0, now())
          RETURNING id`;
        await tx.$executeRaw`UPDATE public.portal_inbox_attachment
          SET scan_status = 'CLEAN' WHERE id = ${anlage.id}::uuid`;
        await createPortalInboxThreadTx(tx, kontakt, {
          subject: 'Unterlagen',
          topic: 'DOCUMENTS',
          body: 'Anbei die Unterlagen.',
          clientMutationId: randomUUID(),
          batchId: batch.id,
        });
        return anlage.id;
      }),
    ).catch((error: unknown) => {
      // Schon die Datenbank nimmt keinen Speicherort an, den die Anwendung nicht vergibt.
      erwarteDbFehler(error, /row-level security policy|check constraint/);
      return null;
    });

    if (attachmentId) {
      const form = new FormData();
      form.set('attachmentId', attachmentId);
      form.set('title', 'Beleg');
      form.set('documentTypeId', documentTypeId);
      await acceptInboxAttachmentAction(form);
    }

    const freigegeben = await owner.document.findMany({
      where: { clientId: f.clientId, sharedWithClientAt: { not: null } },
      select: { versions: { select: { storageBucket: true, sha256: true } } },
    });
    expect(
      freigegeben.flatMap((d) => d.versions).filter((v) => Buffer.from(v.sha256).equals(sha256)),
    ).toEqual([]);
  });
});
