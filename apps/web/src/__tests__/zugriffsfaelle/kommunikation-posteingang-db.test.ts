// Fachkatalog: ACCESS-CLIENT-MODE-001, PORTAL-INBOX-SUBMISSION-001, MAIL-INBOX-001
import { imPortalprozess } from '@taxtronik/db/testing/zwei-prozesse';
import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { fall, formular, liefertDatei, pruefeZugriff } from './pruefe';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import { getBucketForTier } from '@taxtronik/storage';
import { GET as anlageLaden } from '@/app/api/staff/inbox/attachments/[id]/route';
import {
  acceptInboxAttachmentAction,
  assignInboxThreadAction,
  claimInboxThreadAction,
  rejectInboxAttachmentAction,
  reopenInboxThreadAction,
  replyInboxThreadAction,
  resolveInboxThreadAction,
  retryInboxClientNotificationAction,
} from '@/app/staff/(protected)/inbox/actions';
import { importAttachment } from '@/app/staff/(protected)/mailbox/actions';
import {
  createPortalInboxThreadTx,
  createPortalInboxUploadBatchTx,
} from '@/server/inbox/portal-mutations';
import { stageInboxAttachment } from '@/server/inbox/staging-upload';
import { anfrage, PDF, pfad, workerPrueftUploads } from './bausteine';
import { GEHEIM, type Kanzlei } from './kanzlei';
import { welt } from './welt';

const ablagetyp = (k: Kanzlei) =>
  k.owner.documentType.create({
    data: {
      tenantId: k.tenantId,
      name: `Ablage ${randomUUID()}`,
      tier: 'NONE',
      classificationKey: 'GENERAL',
    },
  });

// --- Mandantenpost -----------------------------------------------------------

/** Verlauf des Kontakts, auf Wunsch mit einer eingereichten Anlage. */
async function verlauf(
  k: Kanzlei,
  daten: Partial<Prisma.PortalInboxThreadUncheckedUpdateInput> = {},
  mitAnlage = false,
) {
  await k.owner.tenantSetting.upsert({
    where: { tenantId_key: { tenantId: k.tenantId, key: 'portal.features' } },
    create: { tenantId: k.tenantId, key: 'portal.features', value: { clientInbox: true } },
    update: {},
  });
  const kontakt = {
    tenantId: k.tenantId,
    clientId: k.vertraulich.id,
    contactId: k.vertraulich.kontaktId,
  };
  const context = {
    tenantId: k.tenantId,
    actorId: kontakt.contactId,
    actorType: 'CLIENT_CONTACT' as const,
  };
  const alsKontakt = <T>(tun: (tx: TxClient) => Promise<T>) =>
    imPortalprozess(() => withTenantContext(context, tun));
  let batchId: string | undefined;
  let attachmentId = '';
  if (mitAnlage) {
    const batch = await alsKontakt((tx) =>
      createPortalInboxUploadBatchTx(tx, kontakt, { purpose: 'NEW_THREAD' }),
    );
    batchId = batch.id;
    ({ attachmentId } = await imPortalprozess(() =>
      stageInboxAttachment({
        actor: { context, ...kontakt },
        batchId: batch.id,
        fileData: PDF,
        originalName: `${GEHEIM}.pdf`,
      }),
    ));
  }
  const { threadId } = await alsKontakt((tx) =>
    createPortalInboxThreadTx(tx, kontakt, {
      subject: `Rückfrage ${GEHEIM}`,
      topic: 'GENERAL',
      body: 'Anbei die Unterlagen.',
      clientMutationId: randomUUID(),
      batchId,
    }),
  );
  await workerPrueftUploads(k);
  await k.owner.portalInboxThread.update({ where: { id: threadId }, data: daten });
  return { threadId, attachmentId };
}
const mitAnlage = (k: Kanzlei) => verlauf(k, {}, true);

/** Antwort der Kanzlei, zu der noch kein Mailhinweis hinausging. */
async function antwort(k: Kanzlei) {
  const { threadId } = await verlauf(k);
  const actorId = k.personen.zustaendig;
  return withTenantContext({ tenantId: k.tenantId, actorId, actorType: 'STAFF' }, (tx) =>
    tx.portalInboxMessage.create({
      data: {
        tenantId: k.tenantId,
        clientId: k.vertraulich.id,
        threadId,
        authorType: 'STAFF',
        authorId: actorId,
        body: 'Danke für die Unterlagen.',
        clientMutationId: randomUUID(),
      },
    }),
  );
}

// --- Postfach der Kanzlei ----------------------------------------------------

const SHA256 = createHash('sha256').update(PDF).digest();

async function mailanhang(
  k: Kanzlei,
  documentTypeId: string,
  daten: Partial<Prisma.InboundAttachmentUncheckedCreateInput> = {},
) {
  const { id: mailboxId } = await k.owner.inboundMailbox.create({
    data: {
      tenantId: k.tenantId,
      name: 'Posteingang',
      host: 'imap.example.test',
      username: 'kanzlei@example.test',
    },
  });
  const { id: messageId } = await k.owner.inboundMessage.create({
    data: { mailboxId, uidValidity: '1', uid: 1, status: 'COMPLETE' },
  });
  const storageKey = `${k.tenantId}/inbound-staging/${randomUUID()}/${SHA256.toString('hex')}`;
  welt.objekte.set(`${getBucketForTier('NONE')}/${storageKey}`, PDF);
  const { id } = await k.owner.inboundAttachment.create({
    data: {
      messageId,
      part: 1,
      filename: 'beleg.pdf',
      mimeType: 'application/pdf',
      sha256: SHA256.toString('hex'),
      sizeBytes: PDF.length,
      status: 'CLEAN',
      storageKey,
      ...daten,
    },
  });
  return { id, documentTypeId };
}

/** Anhang, dessen Übernahme in die Akte des vertraulichen Mandanten begonnen hat. */
async function begonnenerImport(k: Kanzlei) {
  const { id: documentTypeId } = await ablagetyp(k);
  const { id: documentId } = await k.owner.document.create({
    data: {
      tenantId: k.tenantId,
      clientId: k.vertraulich.id,
      title: `Beleg ${GEHEIM}`,
      classification: 'GENERAL',
      mimeType: 'application/pdf',
      documentTypeId,
      versions: {
        create: {
          versionNo: 1,
          storageBucket: getBucketForTier('NONE'),
          storageKey: `tenants/${k.tenantId}/none/${randomUUID()}`,
          sha256: SHA256,
          sizeBytes: BigInt(PDF.length),
          createdById: k.personen.zustaendig,
        },
      },
    },
  });
  return mailanhang(k, documentTypeId, {
    status: 'IMPORTING',
    clientId: k.vertraulich.id,
    documentId,
    filename: `Beleg ${GEHEIM}.pdf`,
  });
}

pruefeZugriff('Posteingang', [
  fall(claimInboxThreadAction)({
    vorbereiten: (k) => verlauf(k, { assignedStaffId: null }),
    angaben: (_k, { threadId }) => [formular({ threadId })],
  }),
  fall(assignInboxThreadAction)({
    vorbereiten: (k) => verlauf(k),
    angaben: (k, { threadId }) => [formular({ threadId, staffId: k.personen.leitung })],
  }),
  fall(replyInboxThreadAction)({
    vorbereiten: (k) => verlauf(k),
    angaben: (_k, { threadId }) => [
      formular({ threadId, body: 'Danke.', clientMutationId: randomUUID() }),
    ],
  }),
  fall(resolveInboxThreadAction)({
    vorbereiten: (k) => verlauf(k),
    angaben: (_k, { threadId }) => [formular({ threadId })],
  }),
  fall(reopenInboxThreadAction)({
    vorbereiten: (k) =>
      verlauf(k, {
        status: 'RESOLVED',
        attention: 'NONE',
        resolvedAt: new Date(),
        resolvedByStaffId: k.personen.zustaendig,
      }),
    angaben: (_k, { threadId }) => [formular({ threadId })],
  }),
  fall(retryInboxClientNotificationAction)({
    vorbereiten: antwort,
    angaben: (_k, { id }) => [formular({ messageId: id })],
  }),
  fall(acceptInboxAttachmentAction)({
    vorbereiten: async (k) => ({ ...(await mitAnlage(k)), typ: (await ablagetyp(k)).id }),
    angaben: (_k, { attachmentId, typ }) => [
      formular({ attachmentId, title: 'Kontoauszug', documentTypeId: typ }),
    ],
  }),
  fall(rejectInboxAttachmentAction)({
    vorbereiten: mitAnlage,
    angaben: (_k, { attachmentId }) => [formular({ attachmentId, reason: 'DUPLICATE' })],
  }),
  fall(anlageLaden)({
    variante: 'inbox/attachments/[id]',
    vorbereiten: mitAnlage,
    angaben: (_k, { attachmentId: id }) => [
      anfrage(`/api/staff/inbox/attachments/${id}`),
      pfad({ id }),
    ],
    liest: liefertDatei,
  }),
  fall(importAttachment)({
    variante: 'neue Zuordnung',
    vorbereiten: async (k) => mailanhang(k, (await ablagetyp(k)).id),
    angaben: (_k, v, clientId) => [null, formular({ ...v, clientId })],
  }),
  fall(importAttachment)({
    variante: 'begonnene Übernahme',
    vorbereiten: begonnenerImport,
    fremderMandant: true,
    angaben: (_k, v, clientId) => [null, formular({ ...v, clientId })],
  }),
]);
