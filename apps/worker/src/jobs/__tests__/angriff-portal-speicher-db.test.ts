// =============================================================================
// Ein übernommener Portalprozess lässt den Worker fremde Dateien löschen.
//
// Der Kontakt nennt den Speicherort seines Postfachanhangs selbst. Die Datenbank vergleicht
// ihn Zeichen für Zeichen mit vergebenen Schlüsseln, SeaweedFS fasst doppelte Schrägstriche
// zusammen: `tenants/<Kanzlei>//none/…` ist dieselbe Datei wie `tenants/<Kanzlei>/none/…`.
// Der Worker darf auch in die Ablage des Personals schreiben, das Portal nicht.
// Fachkatalog: DOC-UPLOAD-JOURNAL-001, PORTAL-INBOX-SUBMISSION-001, ACCESS-TENANT-RLS-001
// =============================================================================

import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { alsPortalkontakt, portalClient } from '@taxtronik/db/testing/portalanmeldung';

const h = vi.hoisted(() => ({ geloescht: [] as string[] }));

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {}, queues: {} }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../maintenance-backlog', () => ({
  recordMaintenanceBacklog: async () => ({ count: 0 }),
}));
vi.mock('@taxtronik/storage', () => ({
  NULL_VERSION_ID: 'null',
  recoverPreparedBytesCommit: async () => null,
  // Wie SeaweedFS 4.54: DeleteObject trifft auch die Schreibweise mit doppeltem Schrägstrich.
  deleteObjectVersion: async (bucket: string, key: string) => {
    h.geloescht.push(`${bucket}:${key.replace(/\/{2,}/g, '/')}`);
  },
}));

import { prismaOwner as owner } from '../../prisma-owner';
import {
  createActiveClientFixture,
  createStaffFixture,
  createTenantFixture,
} from '../../__tests__/app-role-db';
import { runPortalInboxCleanup } from '../portal-inbox-cleanup';
import { runStorageOrphanCleanup } from '../storage-orphan-cleanup';

dbSuite('Speicherorte aus dem Portalprozess', () => {
  it('führen den Worker nicht zur Datei eines internen Dokuments', async () => {
    const tenantId = await createTenantFixture(owner, 'angriff-portal');
    const person = await createStaffFixture(owner, tenantId, { name: 'angriff-portal' });
    const clientId = await createActiveClientFixture(owner, tenantId, person, 'angriff-portal');
    const { id: kontakt } = await owner.clientContact.create({
      data: { tenantId, clientId, email: `${randomUUID()}@example.test`, fullName: 'Max Beispiel' },
    });
    await owner.tenantSetting.create({
      data: { tenantId, key: 'portal.features', value: { clientInbox: true } },
    });
    const ablage = `tenants/${tenantId}`;
    const datei = `none/2026/12/${randomUUID()}.bin`;
    const eigene = `${ablage}/none/2026/12/${randomUUID()}.bin`;
    await owner.document.create({
      data: {
        tenantId,
        title: 'Interner Vermerk',
        classification: 'STAFF_PRIVATE',
        mimeType: 'application/pdf',
        versions: {
          create: {
            versionNo: 1,
            storageBucket: 'staff-private',
            storageKey: `${ablage}/${datei}`,
            sha256: new Uint8Array(32),
            sizeBytes: 1n,
            createdById: person,
          },
        },
      },
    });

    const portal = portalClient();
    const einreichen = (bucket: string, key: string) =>
      alsPortalkontakt(portal, owner, kontakt, async (tx) => {
        const batch = await tx.portalInboxUploadBatch.create({
          data: { tenantId, clientId, createdByContactId: kontakt, purpose: 'NEW_THREAD' },
          select: { id: true },
        });
        await tx.$executeRaw`
          INSERT INTO public.portal_inbox_attachment (tenant_id, client_id, batch_id, original_name,
            mime_type, storage_bucket, storage_key, sha256, size_bytes, position, updated_at)
          VALUES (${tenantId}::uuid, ${clientId}::uuid, ${batch.id}::uuid, 'beleg.pdf',
            'application/pdf', ${bucket}, ${key}, ${new Uint8Array(32)}, 1, 0, now())`;
        await tx.$executeRaw`UPDATE public.portal_inbox_upload_batch
          SET status = 'DISCARDED', discarded_at = now() WHERE id = ${batch.id}::uuid`;
      });
    try {
      // Schon die Datenbank nimmt keinen Speicherort an, den die Anwendung nicht vergibt.
      for (const [bucket, key] of [
        ['staff-private', `${ablage}//${datei}`],
        ['staff-private', `${ablage}/${datei}`],
        ['general', `${ablage}//${datei}`],
        ['general', `${ablage}/none/../${datei}`],
      ] as const) {
        await dbAbgewiesen(
          () => einreichen(bucket, key),
          /row-level security policy|check constraint/,
          `${bucket} ${key}`,
        );
      }
      await einreichen('general', eigene);
    } finally {
      await portal.$disconnect();
    }

    const spaeter = Date.now() + 3 * 24 * 60 * 60_000;
    await runPortalInboxCleanup(new Date(spaeter));
    await runStorageOrphanCleanup(new Date(spaeter + 60 * 60_000));

    expect(h.geloescht).not.toContain(`staff-private:${ablage}/${datei}`);
    expect(h.geloescht.filter((ort) => ort.includes(tenantId))).toEqual([]);
  });
});
