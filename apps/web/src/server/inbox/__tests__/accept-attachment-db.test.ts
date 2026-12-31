// Fachkatalog: DOC-UPLOAD-JOURNAL-001
// Fachkatalog: PORTAL-INBOX-SUBMISSION-001
// Fachkatalog: DOC-PORTAL-SHARING-001
// Übernahme einer Portal-Anlage nach einem Abbruch, durchgehend gegen echtes
// PostgreSQL als taxtronik_app und taxtronik_portal: Hochladen und Absenden im Kontakt-Kontext,
// Übernehmen über die echte Kanzlei-Action. Ersetzt werden Session, Next-Cache,
// Logger und der Object Store.
//
// Zuvor stand nach dem Neuladen wieder der Dateiname als Titel da und der Typ
// war leer; damit scheiterte jede Fortsetzung mit „kann sicher fortgesetzt
// werden“, ohne den Grund zu nennen.
import { imPortalprozess } from '@taxtronik/db/testing/zwei-prozesse';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { PortalSession } from '@/server/auth/portal';
import { createInboxDbFixture, staffSessionOf, type InboxDbFixture } from './inbox-db-fixture';
import { schliesseUploadsAb } from '@/server/documents/__tests__/upload-abschluss';
import { memoryStorage } from './inbox-memory-storage';

const h = vi.hoisted(() => ({ session: null as unknown }));

vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@taxtronik/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/storage')>()),
  ...(await import('./inbox-memory-storage')),
}));

import { prisma, withTenantContext } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import {
  acceptInboxAttachmentAction,
  rejectInboxAttachmentAction,
} from '@/app/staff/(protected)/inbox/actions';
import { portalInboxAttachmentDownloadResponse } from '../attachment-delivery';
import { createPortalInboxThreadTx, createPortalInboxUploadBatchTx } from '../portal-mutations';
import { getPortalInboxThreadTx, getStaffInboxThreadTx } from '../queries';
import { stageInboxAttachment } from '../staging-upload';

const CONTINUABLE = 'Die Übernahme wurde unterbrochen und kann sicher fortgesetzt werden.';

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
}

dbSuite('Mandantenpost: unterbrochene Übernahme', () => {
  let f: InboxDbFixture;
  const types = { statement: '', other: '' };

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    f = await createInboxDbFixture(owner);
    const type = async (name: string) =>
      (
        await owner.documentType.create({
          data: { tenantId: f.tenantId, name, tier: 'GOBD', retentionYears: 8 },
          select: { id: true },
        })
      ).id;
    types.statement = await type('Kontoauszug');
    types.other = await type('Sonstiger Beleg');
  });

  beforeEach(() => {
    h.session = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
    memoryStorage.failCommits = 0;
  });

  const contact = () => ({
    tenantId: f.tenantId,
    clientId: f.clientId,
    contactId: f.contactId,
  });
  const contactCtx = () => ({
    tenantId: f.tenantId,
    actorId: f.contactId,
    actorType: 'CLIENT_CONTACT' as const,
  });

  /** Gesendete Anlage; ohne Angabe hat der Worker sie schon geprüft. */
  async function submittedAttachment(
    geprueft = true,
  ): Promise<{ threadId: string; attachmentId: string }> {
    const { id: batchId } = await imPortalprozess(() =>
      withTenantContext(contactCtx(), (tx) =>
        createPortalInboxUploadBatchTx(tx, contact(), { purpose: 'NEW_THREAD' }),
      ),
    );
    const { attachmentId } = await imPortalprozess(() =>
      stageInboxAttachment({
        actor: { context: contactCtx(), ...contact() },
        batchId,
        fileData: Buffer.from(`%PDF-1.7 ${randomUUID()}`),
        originalName: 'scan_0815.pdf',
      }),
    );
    const { threadId } = await imPortalprozess(() =>
      withTenantContext(contactCtx(), (tx) =>
        createPortalInboxThreadTx(tx, contact(), {
          subject: 'Unterlagen',
          topic: 'DOCUMENTS',
          body: 'Anbei die Unterlagen.',
          clientMutationId: randomUUID(),
          batchId,
        }),
      ),
    );
    if (geprueft) await schliesseUploadsAb(owner, f.tenantId, { speicher: memoryStorage });
    return { threadId, attachmentId };
  }

  const accept = (attachmentId: string, title: string, documentTypeId: string) =>
    acceptInboxAttachmentAction(form({ attachmentId, title, documentTypeId }));

  /** Die Anlage, wie sie die Detailseite nach dem Neuladen erhält. */
  async function reloaded(threadId: string) {
    const detail = await withTenantContext(
      { tenantId: f.tenantId, actorId: f.adminId, actorType: 'STAFF' },
      (tx) => getStaffInboxThreadTx(tx, staffSessionOf(f.tenantId, f.adminId, 'ADMIN'), threadId),
    );
    return detail!.messages[0]!.attachments[0]!;
  }

  it('übernimmt keine Anlage, die der Worker noch nicht geprüft hat', async () => {
    const { threadId, attachmentId } = await submittedAttachment(false);
    expect(await reloaded(threadId)).toMatchObject({ scanStatus: 'PENDING' });
    expect(await accept(attachmentId, 'Kontoauszug April', types.statement)).toMatchObject({
      ok: false,
    });
    expect(
      await owner.portalInboxAttachment.findUniqueOrThrow({
        where: { id: attachmentId },
        select: { decision: true, acceptedDocumentId: true },
      }),
    ).toEqual({ decision: 'PENDING_REVIEW', acceptedDocumentId: null });
  });

  // Die Seite liest sichtbare Anlagen und Quittungen nacheinander. Wurde die Prüfung dazwischen
  // fertig, fehlte die Anlage in beiden Listen, und ohne Prüfstand lud die Seite auch nicht nach.
  it('zeigt dem Kontakt eine Anlage, deren Prüfung während des Ladens fertig wird', async () => {
    const { threadId, attachmentId } = await submittedAttachment(false);
    const detail = await imPortalprozess(() =>
      withTenantContext(contactCtx(), (tx) => {
        const waehrenddessen = new Proxy(tx, {
          get: (ziel, name) =>
            name !== '$queryRaw'
              ? Reflect.get(ziel, name)
              : async (...abfrage: Parameters<typeof tx.$queryRaw>) => {
                  if (String(abfrage[0]).includes('portal_inbox_attachment_receipts')) {
                    await schliesseUploadsAb(owner, f.tenantId, { speicher: memoryStorage });
                  }
                  return ziel.$queryRaw(...abfrage);
                },
        });
        return getPortalInboxThreadTx(waehrenddessen, contact(), threadId);
      }),
    );
    expect(detail!.messages[0]!.attachments).toMatchObject([
      {
        id: attachmentId,
        scanStatus: 'CLEAN',
        downloadHref: `/api/portal/inbox/attachments/${attachmentId}`,
      },
    ]);
  });

  it('nennt nach dem Neuladen die begonnene Zuordnung und setzt genau sie fort', async () => {
    const { threadId, attachmentId } = await submittedAttachment();
    expect(await reloaded(threadId)).toMatchObject({ begunAcceptance: null });

    memoryStorage.failCommits = 1;
    const first = await accept(attachmentId, 'Kontoauszug Mai', types.statement);
    expect(first).toMatchObject({
      ok: false,
      error: CONTINUABLE,
      pendingDocumentId: expect.any(String),
    });
    const { pendingDocumentId } = first as { pendingDocumentId: string };

    expect(await reloaded(threadId)).toMatchObject({
      decision: 'PENDING_REVIEW',
      begunAcceptance: {
        title: 'Kontoauszug Mai',
        documentTypeId: types.statement,
        documentTypeName: 'Kontoauszug',
      },
    });
    // Interne Zuordnung: Der Mandant sieht den begonnenen Titel nicht.
    const portal = await imPortalprozess(() =>
      withTenantContext(contactCtx(), (tx) => getPortalInboxThreadTx(tx, contact(), threadId)),
    );
    expect(JSON.stringify(portal!.messages[0]!.attachments)).not.toContain('Kontoauszug');

    for (const [title, type] of [
      ['scan_0815.pdf', types.statement],
      ['Kontoauszug Mai', types.other],
    ] as const) {
      const deviating = await accept(attachmentId, title, type);
      expect(deviating.ok).toBe(false);
      expect(deviating.error).toContain('„Kontoauszug Mai“');
      expect(deviating.error).toContain('Kontoauszug');
      expect(deviating.error).not.toBe(CONTINUABLE);
    }

    expect(await accept(attachmentId, 'Kontoauszug Mai', types.statement)).toMatchObject({
      ok: true,
      documentId: pendingDocumentId,
    });
    expect(await reloaded(threadId)).toMatchObject({
      decision: 'ACCEPTED',
      acceptedDocumentId: pendingDocumentId,
      begunAcceptance: null,
    });
  });

  // Fachkatalog: DOC-OBJECT-LOCK-001
  // Der eingebaute GwG-Typ trägt seine feste Frist (5 Jahre) am Dokumenttyp.
  it.each([
    ['NONE', null],
    ['GWG', 5],
    ['GOBD', 6],
  ] as const)('übernimmt eine Anlage mit Dokumenttyp der Schutzstufe %s', async (tier, years) => {
    const { attachmentId } = await submittedAttachment();
    const { id } = await owner.documentType.create({
      data: { tenantId: f.tenantId, name: `Typ ${tier}`, tier, retentionYears: years },
      select: { id: true },
    });
    expect(await accept(attachmentId, `Beleg ${tier}`, id)).toMatchObject({ ok: true });
  });

  // Nimmt die Kanzlei die Freigabe zurück, weist der Abruf die Anlage ab. Die Seite bot
  // den Link weiter an und führte auf „nicht gefunden“.
  it('bietet eine übernommene Anlage nur an, solange das Dokument freigegeben ist', async () => {
    const { threadId, attachmentId } = await submittedAttachment();
    const accepted = await accept(attachmentId, 'Kontoauszug August', types.statement);
    const { documentId } = accepted as { documentId: string };
    const link = async () =>
      (await withTenantContext(contactCtx(), (tx) =>
        getPortalInboxThreadTx(tx, contact(), threadId),
      ))!.messages[0]!.attachments[0]!.downloadHref;
    const status = async () =>
      (
        await portalInboxAttachmentDownloadResponse(
          new NextRequest('https://portal.example.test/api/portal/inbox/attachments/x'),
          { user: contact() } as unknown as PortalSession,
          attachmentId,
        )
      ).status;
    expect(await link()).toBe(`/api/portal/inbox/attachments/${attachmentId}`);
    expect(await status()).toBe(200);

    await owner.document.update({
      where: { id: documentId },
      data: { sharedWithClientAt: null, sharedByStaff: null },
    });
    expect(await link()).toBeNull();
    expect(await status()).toBe(404);
  });

  it('verspricht keine Fortsetzung, wenn noch nichts begonnen wurde', async () => {
    const { threadId, attachmentId } = await submittedAttachment();
    const staged = await owner.portalInboxAttachment.findUniqueOrThrow({
      where: { id: attachmentId },
      select: { storageBucket: true, storageKey: true },
    });
    const key = `${staged.storageBucket}/${staged.storageKey}`;
    const stored = memoryStorage.objects.get(key)!;
    memoryStorage.objects.delete(key);

    const failed = await accept(attachmentId, 'Kontoauszug Juni', types.statement);
    expect(failed.ok).toBe(false);
    expect(failed.error).toBe(
      'Die Datei ist derzeit nicht abrufbar. Bitte versuchen Sie es später erneut.',
    );
    expect(failed.pendingDocumentId).toBeUndefined();
    expect(await reloaded(threadId)).toMatchObject({ begunAcceptance: null });

    // Danach ist eine andere Zuordnung frei wählbar.
    memoryStorage.objects.set(key, stored);
    expect(await accept(attachmentId, 'Beleg Juni', types.other)).toMatchObject({ ok: true });
  });

  it('nennt ein nicht mehr fortsetzbares Dokument und lässt die Anlage ablehnen', async () => {
    const { attachmentId } = await submittedAttachment();
    memoryStorage.failCommits = 1;
    await accept(attachmentId, 'Kontoauszug Juli', types.statement);
    // Die Schutzstufe des Typs wechselt zwischen den Versuchen.
    await owner.documentType.update({
      where: { id: types.statement },
      data: { tier: 'NONE', retentionYears: null },
    });
    const failed = await accept(attachmentId, 'Kontoauszug Juli', types.statement);
    await owner.documentType.update({
      where: { id: types.statement },
      data: { tier: 'GOBD', retentionYears: 8 },
    });
    expect(failed.ok).toBe(false);
    expect(failed.error).toContain('nicht fortsetzen');
    expect(
      await rejectInboxAttachmentAction(form({ attachmentId, reason: 'OTHER' })),
    ).toMatchObject({ ok: true });
  });
});
