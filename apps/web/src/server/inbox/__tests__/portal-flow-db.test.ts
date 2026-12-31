// Fachkatalog: PORTAL-INBOX-SUBMISSION-001
// Fachkatalog: ACCESS-TENANT-RLS-001
// Fachkatalog: DOC-UPLOAD-JOURNAL-001
// Fachkatalog: DOC-PORTAL-SHARING-001
// Fachkatalog: ACCESS-NOTIFICATION-RECIPIENT-001
// Mandantenpost aus Sicht des Mandanten, durchgehend gegen echtes PostgreSQL:
// die echten Portal-Actions und der echte Uploadweg laufen als taxtronik_portal im
// Kontakt-Kontext (RLS, Trigger, Audit-Kette). Ersetzt werden nur Session,
// Rate-Limit, Next-Cache, Logger und der Object Store. Personen, Rollen,
// Zuständigkeiten und Einstellungen der Kanzlei sind der Rolle verschlossen.
//
// Zuvor scheiterte jeder Uploadentwurf an der Frist (App-Uhr + 24 h liegt immer
// hinter Transaktionsbeginn + 24 h) und jede Antwort an der Zeilensperre (unter
// RLS liefert FOR UPDATE nur Zeilen mit UPDATE-Policy). Tests mit Attrappen und
// der E2E-Lauf ohne Anlage und Mandantenantwort bemerkten beides nicht.
import { imKanzleiprozess, imPortalprozess } from '@taxtronik/db/testing/portalprozess';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { PortalSession } from '@/server/auth/portal';
import {
  createInboxClient,
  createInboxDbFixture,
  createInboxStaff,
  portalSessionOf,
  staffSessionOf,
  type InboxDbFixture,
} from './inbox-db-fixture';
import { schliesseUploadsAb } from '@/server/documents/__tests__/upload-abschluss';
import { memoryStorage } from './inbox-memory-storage';

const h = vi.hoisted(() => ({ session: null as unknown }));

vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => h.session }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/rate-limit', () => ({
  checkPortalWriteLimit: async () => ({ ok: true }),
  checkPortalInboxThreadLimit: async () => ({ ok: true }),
  getClientIp: () => '192.0.2.10',
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@taxtronik/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/storage')>()),
  ...(await import('./inbox-memory-storage')),
}));

import { prisma, withTenantContext, type TxClient } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import {
  addInboxMessageAction,
  createInboxThreadAction,
  createInboxUploadBatchAction,
  discardInboxUploadBatchAction,
} from '@/app/portal/(protected)/inbox/actions';
import { portalInboxAttachmentDownloadResponse } from '../attachment-delivery';
import { getPortalInboxThreadTx } from '../queries';
import { stageInboxAttachment } from '../staging-upload';
import { replyInboxThreadTx, resolveInboxThreadTx } from '../staff-mutations';

const DAY_MS = 24 * 60 * 60 * 1000;

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
}

dbSuite('Mandantenpost: Senden, Antworten und Verwerfen', () => {
  let f: InboxDbFixture;

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_portal');
    f = await createInboxDbFixture(owner);
  });

  beforeEach(() => {
    h.session = portalSessionOf(f) satisfies PortalSession;
    memoryStorage.failCommits = 0;
  });

  /** Formular einer Seite, die den Mandanten der Sitzung zeigt. */
  const shownForm = (values: Record<string, string>) =>
    form({ ...values, shownClientId: (h.session as PortalSession).user.clientId });

  const alsKanzlei = <T>(work: (tx: TxClient) => Promise<T>) =>
    imKanzleiprozess(() =>
      withTenantContext({ tenantId: f.tenantId, actorId: f.adminId, actorType: 'STAFF' }, work),
    );

  async function draft(purpose: 'NEW_THREAD' | 'REPLY', targetThreadId = ''): Promise<string> {
    const created = await createInboxUploadBatchAction(shownForm({ purpose, targetThreadId }));
    expect(created).toMatchObject({ ok: true, batchId: expect.any(String) });
    return (created as { batchId: string }).batchId;
  }

  async function upload(batchId: string, name: string): Promise<string> {
    const staged = await stageInboxAttachment({
      actor: {
        context: { tenantId: f.tenantId, actorId: f.contactId, actorType: 'CLIENT_CONTACT' },
        tenantId: f.tenantId,
        clientId: f.clientId,
        contactId: f.contactId,
      },
      batchId,
      fileData: Buffer.from(`%PDF-1.7 ${name} ${randomUUID()}`),
      originalName: name,
    });
    return staged.attachmentId;
  }

  async function newThread(): Promise<string> {
    const created = await createInboxThreadAction(
      shownForm({
        subject: 'Unterlagen zum Jahresabschluss',
        topic: 'DOCUMENTS',
        body: 'Guten Tag',
        clientMutationId: randomUUID(),
        batchId: '',
      }),
    );
    expect(created).toMatchObject({ ok: true, threadId: expect.any(String) });
    return (created as { threadId: string }).threadId;
  }

  it('legt Uploadentwürfe für ein neues Anliegen und eine Antwort mit genau 24 Stunden Frist an', async () => {
    const threadId = await newThread();
    for (const batchId of [await draft('NEW_THREAD'), await draft('REPLY', threadId)]) {
      const row = await owner.portalInboxUploadBatch.findUniqueOrThrow({ where: { id: batchId } });
      expect(row.status).toBe('OPEN');
      const ttl = row.expiresAt.getTime() - row.createdAt.getTime();
      // created_at setzt Prisma im Client, die Frist die Datenbank ab Transaktionsbeginn.
      expect(Math.abs(ttl - DAY_MS)).toBeLessThan(5_000);
      expect(await discardInboxUploadBatchAction(form({ id: batchId }))).toEqual({ ok: true });
    }
  });

  it('sendet ein neues Anliegen mit zwei Anlagen und wiederholt es ohne zweite Nachricht', async () => {
    const batchId = await draft('NEW_THREAD');
    const attachments = [
      await upload(batchId, 'beleg-1.pdf'),
      await upload(batchId, 'beleg-2.pdf'),
    ];
    const data = shownForm({
      subject: 'Belege Mai',
      topic: 'DOCUMENTS',
      body: 'Anbei die Belege.',
      clientMutationId: randomUUID(),
      batchId,
    });
    const sent = await createInboxThreadAction(data);
    expect(sent).toMatchObject({ ok: true, idempotent: false });
    const { threadId, messageId } = sent as { threadId: string; messageId: string };

    expect(
      await owner.portalInboxUploadBatch.findUniqueOrThrow({
        where: { id: batchId },
        select: { status: true, attachments: { select: { id: true, messageId: true } } },
      }),
    ).toEqual({
      status: 'CONSUMED',
      attachments: expect.arrayContaining(attachments.map((id) => ({ id, messageId }))),
    });
    expect(
      await owner.notification.findMany({
        where: { tenantId: f.tenantId, resourceId: threadId },
        select: { staffId: true, kind: true, resourceType: true },
      }),
    ).toEqual([
      { staffId: f.adminId, kind: 'PORTAL_INBOX_ACTIVITY', resourceType: 'portal_inbox_thread' },
    ]);

    expect(await createInboxThreadAction(data)).toMatchObject({ ok: true, idempotent: true });
    expect(await owner.portalInboxMessage.count({ where: { threadId } })).toBe(1);
  });

  // Den Verlauf sehen alle aktiven Kontakte des Mandanten. Der Link an der Anlage einer
  // Kollegin führte dort zu „nicht gefunden“: Der Abruf fragte nach dem Upload, und den
  // sieht nur, wer ihn angelegt hat.
  it('lädt die Anlage im gemeinsamen Verlauf auch für andere Kontakte des Mandanten', async () => {
    const contact = async (clientId: string) => ({
      tenantId: f.tenantId,
      clientId,
      contactId: (
        await owner.clientContact.create({
          data: {
            tenantId: f.tenantId,
            clientId,
            email: `kollegin-${randomUUID()}@example.test`,
            fullName: 'Erika Muster',
          },
        })
      ).id,
    });
    const colleague = await contact(f.clientId);
    const other = await createInboxClient(owner, f.tenantId, f.adminId, 'Viertes Beispiel GmbH');
    const stranger = await contact(other.clientId);
    const download = (user: typeof colleague, attachmentId: string) =>
      portalInboxAttachmentDownloadResponse(
        new NextRequest('https://portal.example.test/api/portal/inbox/attachments/x'),
        { user } as unknown as PortalSession,
        attachmentId,
      );

    const batchId = await draft('NEW_THREAD');
    const attachmentId = await upload(batchId, 'beleg.pdf');
    expect((await download(f, attachmentId)).status).toBe(404);
    expect((await download(colleague, attachmentId)).status).toBe(404);
    const sent = await createInboxThreadAction(
      shownForm({
        subject: 'Belege Juni',
        topic: 'DOCUMENTS',
        body: 'Anbei der Beleg.',
        clientMutationId: randomUUID(),
        batchId,
      }),
    );
    const { threadId } = sent as { threadId: string };

    const attachments = async () =>
      (await withTenantContext(
        { tenantId: f.tenantId, actorId: colleague.contactId, actorType: 'CLIENT_CONTACT' },
        (tx) => getPortalInboxThreadTx(tx, colleague, threadId),
      ))!.messages[0]!.attachments;
    // Bis zum Ergebnis der Virenprüfung steht die Anlage im Verlauf, ist aber nicht abrufbar.
    expect(await attachments()).toMatchObject([{ id: attachmentId, downloadHref: null }]);
    expect((await download(f, attachmentId)).status).toBe(404);
    await schliesseUploadsAb(owner, f.tenantId, { speicher: memoryStorage });
    expect(await attachments()).toMatchObject([
      { id: attachmentId, downloadHref: `/api/portal/inbox/attachments/${attachmentId}` },
    ]);
    for (const user of [f, colleague]) {
      const response = await download(user, attachmentId);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('%PDF-1.7 beleg.pdf');
    }
    expect((await download(stranger, attachmentId)).status).toBe(404);
    const protocol = await owner.auditLog.findMany({
      where: { resourceId: attachmentId, action: 'portal_inbox.attachment_download_stream_opened' },
      select: { actorId: true },
    });
    expect(protocol.map((entry) => entry.actorId).sort()).toEqual(
      [f.contactId, colleague.contactId].sort(),
    );
  });

  it('antwortet im bestehenden Verlauf, auch mit Anlage und nach einer Kanzleiantwort', async () => {
    const threadId = await newThread();
    const own = await addInboxMessageAction(
      form({
        threadId,
        body: 'Noch eine Ergänzung.',
        clientMutationId: randomUUID(),
        batchId: '',
      }),
    );
    expect(own).toMatchObject({ ok: true, threadId, idempotent: false });

    await alsKanzlei((tx) =>
      replyInboxThreadTx(tx, staffSessionOf(f.tenantId, f.adminId, 'ADMIN'), {
        threadId,
        body: 'Bitte senden Sie die Rechnung.',
        clientMutationId: randomUUID(),
      }),
    );
    expect(
      await owner.portalInboxThread.findUniqueOrThrow({
        where: { id: threadId },
        select: { attention: true },
      }),
    ).toEqual({ attention: 'CLIENT' });

    const batchId = await draft('REPLY', threadId);
    const attachmentId = await upload(batchId, 'rechnung.pdf');
    const data = form({
      threadId,
      body: 'Hier ist die Rechnung.',
      clientMutationId: randomUUID(),
      batchId,
    });
    const reply = await addInboxMessageAction(data);
    expect(reply).toMatchObject({ ok: true, threadId, idempotent: false });
    const { messageId } = reply as { messageId: string };

    const thread = await owner.portalInboxThread.findUniqueOrThrow({
      where: { id: threadId },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    expect(thread.attention).toBe('STAFF');
    expect(thread.messages.map((message) => message.authorType)).toEqual([
      'CLIENT_CONTACT',
      'CLIENT_CONTACT',
      'STAFF',
      'CLIENT_CONTACT',
    ]);
    expect(thread.lastMessageAt).toEqual(thread.messages.at(-1)!.createdAt);
    expect(
      await owner.portalInboxAttachment.findUniqueOrThrow({
        where: { id: attachmentId },
        select: { messageId: true, scanStatus: true, decision: true },
      }),
    ).toEqual({ messageId, scanStatus: 'PENDING', decision: 'PENDING_REVIEW' });
    expect(
      await owner.auditLog.count({
        where: { tenantId: f.tenantId, action: 'portal_inbox.message_created' },
      }),
    ).toBeGreaterThanOrEqual(2);

    expect(await addInboxMessageAction(data)).toMatchObject({
      ok: true,
      messageId,
      idempotent: true,
    });
    expect(await owner.portalInboxMessage.count({ where: { threadId } })).toBe(4);
  });

  it('meldet neue Post der zugewiesenen Person, sonst den Hauptbearbeitern, sonst der Leitung', async () => {
    const anna = await createInboxClient(owner, f.tenantId, f.adminId, 'Drittes Beispiel GmbH');
    h.session = portalSessionOf({ ...f, ...anna });
    const person = (role: 'PARTNER' | 'EMPLOYEE', inbox: boolean) =>
      createInboxStaff(owner, f.tenantId, { role, inbox });
    const [partner, zweite, ohneRecht, fremde] = [
      await person('PARTNER', false),
      await person('EMPLOYEE', true),
      await person('EMPLOYEE', false),
      await person('EMPLOYEE', true),
    ];
    const pruefer = await owner.staffUser.create({
      data: {
        tenantId: f.tenantId,
        email: `pruefer-${randomUUID()}@example.test`,
        fullName: 'Person Prüfung',
        passwordHash: 'x',
        accountKind: 'FIBU_AUDITOR',
      },
    });
    const leitung = [f.adminId, partner].sort();
    const threadId = await newThread();
    const empfaenger = async () => {
      await owner.notification.deleteMany({ where: { resourceId: threadId } });
      expect(
        await addInboxMessageAction(
          form({ threadId, body: 'Ergänzung', clientMutationId: randomUUID(), batchId: '' }),
        ),
      ).toMatchObject({ ok: true });
      const rows = await owner.notification.findMany({
        where: { resourceId: threadId },
        select: { staffId: true },
      });
      return rows.map((row) => row.staffId).sort();
    };
    const zustaendig = (staffId: string) =>
      owner.clientResponsibility.create({
        data: {
          tenantId: f.tenantId,
          clientId: anna.clientId,
          staffId,
          role: 'HAUPTBEARBEITER',
        },
      });
    const zuweisen = (assignedStaffId: string) =>
      owner.portalInboxThread.update({ where: { id: threadId }, data: { assignedStaffId } });

    // Ohne das Recht auf die Mandantenpost zählt die Zuständigkeit nicht; ein
    // Prüferkonto erhält nie einen Hinweis.
    await zustaendig(pruefer.id);
    await zustaendig(ohneRecht);
    expect(await empfaenger()).toEqual(leitung);
    await zustaendig(f.caseworkerId);
    expect(await empfaenger()).toEqual([f.caseworkerId]);
    await zustaendig(zweite);
    expect(await empfaenger()).toEqual([f.caseworkerId, zweite].sort());

    await zuweisen(fremde);
    expect(await empfaenger()).toEqual([fremde]);
    // Den vertraulichen Mandanten sieht die zugewiesene Person nicht.
    await owner.client.update({ where: { id: anna.clientId }, data: { vertraulich: true } });
    expect(await empfaenger()).toEqual([f.caseworkerId, zweite].sort());
    await zuweisen(zweite);
    expect(await empfaenger()).toEqual([zweite]);
    await owner.staffUser.updateMany({
      where: { id: { in: [zweite, f.caseworkerId, partner] } },
      data: { active: false },
    });
    try {
      expect(await empfaenger()).toEqual([f.adminId]);
    } finally {
      await owner.staffUser.update({ where: { id: f.caseworkerId }, data: { active: true } });
    }
  });

  it('unterscheidet erledigte von fremden Verläufen, ohne fremde preiszugeben', async () => {
    const threadId = await newThread();
    await alsKanzlei((tx) =>
      resolveInboxThreadTx(tx, staffSessionOf(f.tenantId, f.adminId, 'ADMIN'), threadId),
    );
    const reply = (target: string) =>
      addInboxMessageAction(
        form({ threadId: target, body: 'Hallo', clientMutationId: randomUUID(), batchId: '' }),
      );
    expect(await reply(threadId)).toMatchObject({
      ok: false,
      error: 'Dieser Verlauf ist erledigt. Bitte beginnen Sie ein neues Anliegen.',
    });

    const other = await createInboxClient(owner, f.tenantId, f.adminId, 'Zweites Beispiel GmbH');
    h.session = portalSessionOf({ ...f, ...other });
    expect(await reply(threadId)).toMatchObject({ ok: false, error: 'Verlauf nicht gefunden.' });
    expect(await reply(randomUUID())).toMatchObject({
      ok: false,
      error: 'Verlauf nicht gefunden.',
    });
  });

  it('wartet auf eine laufende Kanzleiaktion und meldet danach den erledigten Verlauf', async () => {
    const threadId = await newThread();
    let pending: ReturnType<typeof addInboxMessageAction> | undefined;
    await alsKanzlei(async (tx) => {
      const [backend] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
      await resolveInboxThreadTx(tx, staffSessionOf(f.tenantId, f.adminId, 'ADMIN'), threadId);
      pending = imPortalprozess(() =>
        addInboxMessageAction(
          form({ threadId, body: 'Gleichzeitig', clientMutationId: randomUUID(), batchId: '' }),
        ),
      );
      // Erst committen, wenn die Antwort nachweislich auf diese Transaktion wartet.
      await vi.waitFor(
        async () => {
          const [waiting] = await owner.$queryRaw<Array<{ count: number }>>`
            SELECT count(*)::int AS count FROM pg_stat_activity
             WHERE ${backend!.pid}::int = ANY (pg_blocking_pids(pid))`;
          expect(waiting?.count).toBeGreaterThan(0);
        },
        { timeout: 4_000, interval: 25 },
      );
    });
    expect(await pending).toMatchObject({
      ok: false,
      error: 'Dieser Verlauf ist erledigt. Bitte beginnen Sie ein neues Anliegen.',
    });
    expect(await owner.portalInboxMessage.count({ where: { threadId } })).toBe(1);
  });

  // Fachkatalog: DSGVO-OPERATIONAL-RETENTION-001
  it('verwirft einen Antwort-Entwurf auch nach dem Erledigen des Verlaufs, wiederholt ohne Fehler', async () => {
    const threadId = await newThread();
    const batchId = await draft('REPLY', threadId);
    await upload(batchId, 'entwurf.pdf');
    await alsKanzlei((tx) =>
      resolveInboxThreadTx(tx, staffSessionOf(f.tenantId, f.adminId, 'ADMIN'), threadId),
    );

    expect(await discardInboxUploadBatchAction(form({ id: batchId }))).toEqual({ ok: true });
    expect(
      await owner.portalInboxUploadBatch.findUniqueOrThrow({
        where: { id: batchId },
        select: { status: true, discardedAt: true },
      }),
    ).toEqual({ status: 'DISCARDED', discardedAt: expect.any(Date) });

    // Doppelklick bzw. Wiederholung nach Verbindungsabbruch.
    expect(await discardInboxUploadBatchAction(form({ id: batchId }))).toEqual({ ok: true });
    expect(
      await owner.auditLog.count({
        where: { resourceId: batchId, action: 'portal_inbox.upload_batch_discarded' },
      }),
    ).toBe(1);
  });

  // Nach dem Neuladen kennt die Seite ihren Entwurf nicht mehr. Drei verlassene
  // Entwürfe sperrten den Versand von Anlagen bis zu 24 Stunden.
  it('ersetzt bei drei offenen Entwürfen den ältesten', async () => {
    const other = await createInboxClient(owner, f.tenantId, f.adminId);
    h.session = portalSessionOf({ ...f, ...other }) satisfies PortalSession;
    const actor = { tenantId: f.tenantId, clientId: other.clientId, contactId: other.contactId };
    const context = {
      tenantId: f.tenantId,
      actorId: other.contactId,
      actorType: 'CLIENT_CONTACT' as const,
    };
    const stage = (batchId: string, name: string) =>
      stageInboxAttachment({
        actor: { ...actor, context },
        batchId,
        fileData: Buffer.from(`%PDF-1.7 ${name} ${randomUUID()}`),
        originalName: name,
      });
    const status = async (id: string) =>
      (await owner.portalInboxUploadBatch.findUniqueOrThrow({ where: { id } })).status;

    const drafts = [
      await draft('NEW_THREAD'),
      await draft('NEW_THREAD'),
      await draft('NEW_THREAD'),
    ];
    // Scheitert der Speicher, entsteht keine Anlage.
    memoryStorage.failCommits = 1;
    await anwendungAbgewiesen(
      () => stage(drafts[0]!, 'unterbrochen.pdf'),
      /MEMORY_STORAGE_UNAVAILABLE/,
    );
    expect(await owner.portalInboxAttachment.count({ where: { batchId: drafts[0]! } })).toBe(0);
    await stage(drafts[0]!, 'verlassen.pdf');

    const fourth = await draft('NEW_THREAD');
    expect(await Promise.all([...drafts, fourth].map(status))).toEqual([
      'DISCARDED',
      'OPEN',
      'OPEN',
      'OPEN',
    ]);
    expect(
      await owner.auditLog.count({
        where: { resourceId: drafts[0]!, action: 'portal_inbox.upload_batch_discarded' },
      }),
    ).toBe(1);

    // Die Seite des ersetzten Entwurfs erkennt den Verlust am Code und lädt neu hoch.
    expect(
      await createInboxThreadAction(
        shownForm({
          subject: 'Unterlagen',
          topic: 'DOCUMENTS',
          body: 'Anbei.',
          clientMutationId: randomUUID(),
          batchId: drafts[0]!,
        }),
      ),
    ).toMatchObject({ ok: false, errorCode: 'CONFLICT' });
  });
});
