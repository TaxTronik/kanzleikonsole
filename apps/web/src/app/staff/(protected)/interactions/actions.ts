'use server';
import { z } from 'zod';
import type { TxClient } from '@taxtronik/db';
import { lockWorkflowInstanceTx } from '@taxtronik/db/workflow-lifecycle';
import { withStaff, ActionError } from '@/server/actions/staff-action';
import { assertClientAccessTx } from '@/server/auth/rbac';
import { assertModuleEnabledTx } from '@/server/settings/modules';
import {
  createFeedbackInvitationTx,
  noticeDecisionSnapshot,
} from '@/server/workflows/interactions';
import { domainLabel, NOTICE_KIND_LABELS } from '@/lib/domain-labels';
import { berlinWallClockToUtc, fmtDateShort, isCalendarDay } from '@/lib/fmt';
import { audit } from '@/server/actions/audit';
import { kickMailOutboxDelivery } from '@/server/mail/outbox';
import { isDocumentVersionReady } from '@/server/documents/delivery-readiness';
import { closeRequestsTx } from '@/server/requests/close';
import { enqueueRequestOpenedMailTx } from '@/server/requests/opened-mail';
import { readInstanzNameTx } from '@/server/settings/instanz-name';
import { formEntries, formFlag, parseFormData } from '@/server/actions/form-data';

type NoticeDeadlineState = {
  status: string;
  deadlineCalculationStatus: string;
  manualReviewRequired: boolean;
  appealDeadline: Date | null;
};

function noticeHasReviewableDeadline(
  notice: NoticeDeadlineState,
): notice is NoticeDeadlineState & { appealDeadline: Date } {
  return (
    notice.status === 'GEPRUEFT' &&
    notice.deadlineCalculationStatus === 'CALCULATED' &&
    !notice.manualReviewRequired &&
    Boolean(notice.appealDeadline)
  );
}

type NoticeDocumentForInvitation = {
  id: string;
  deletedAt: Date | null;
  sharedWithClientAt: Date | null;
  versions: Array<{
    id: string;
    scanStatus: string;
    scanCompletedAt: Date | null;
    sha256: Uint8Array<ArrayBufferLike>;
  }>;
};

function portalReadyNoticeDocument(document: NoticeDocumentForInvitation | null): {
  document: NoticeDocumentForInvitation;
  version: NoticeDocumentForInvitation['versions'][number];
} {
  const version = document?.versions[0];
  if (
    !document ||
    document.deletedAt ||
    !document.sharedWithClientAt ||
    !version ||
    !isDocumentVersionReady(version)
  )
    throw new ActionError('Bescheiddokument zuerst ausdrücklich für das Portal freigeben.');
  return { document, version };
}

function responseDeadlineIsAllowed(
  expiresAt: Date | null,
  deadlineEnd: Date | null,
  now: Date,
): expiresAt is Date {
  return Boolean(expiresAt && expiresAt > now && deadlineEnd && expiresAt <= deadlineEnd);
}

export async function inviteNoticeDecisionAction(data: FormData) {
  const parsed = z
    .object({
      noticeId: z.string().uuid(),
      contactId: z.string().uuid(),
      explanation: z.string().trim().min(10).max(5000),
      due: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/)
        .refine((value) => isCalendarDay(value.slice(0, 10))),
    })
    .safeParse(formEntries(data));
  if (!parsed.success)
    return { ok: false, error: 'Bescheid, Kontakt, Erläuterung und Antworttermin prüfen.' };
  const result = await withStaff(
    async (tx, g) => {
      await assertModuleEnabledTx(tx, g.tenantId, 'taxNotices');
      await tx.$queryRaw`SELECT id FROM tax_notice WHERE id=${parsed.data.noticeId}::uuid FOR UPDATE`;
      const notice = await tx.taxNotice.findUnique({
        where: { id: parsed.data.noticeId },
        include: {
          document: { include: { versions: { orderBy: { versionNo: 'desc' }, take: 1 } } },
        },
      });
      if (!notice) throw new ActionError('Bescheid nicht gefunden.');
      await assertClientAccessTx(tx, g.session, notice.clientId);
      if (!noticeHasReviewableDeadline(notice))
        throw new ActionError('Geprüfter Bescheid mit geklärtem Fristvorschlag erforderlich.');
      const { document, version } = portalReadyNoticeDocument(notice.document);
      const expiresAt = berlinWallClockToUtc(parsed.data.due);
      const deadlineEnd = berlinWallClockToUtc(
        `${notice.appealDeadline.toISOString().slice(0, 10)}T23:59`,
      );
      if (!responseDeadlineIsAllowed(expiresAt, deadlineEnd, new Date()))
        throw new ActionError(
          'Antworttermin muss in der Zukunft und spätestens am Fristende liegen.',
        );
      const contact = await tx.clientContact.findFirst({
        where: { id: parsed.data.contactId, clientId: notice.clientId, active: true },
      });
      if (!contact) throw new ActionError('Aktiver Kontakt dieses Mandanten erforderlich.');
      const previous = await tx.clientInteraction.findFirst({
        where: { kind: 'NOTICE', sourceId: notice.id },
        orderBy: { revision: 'desc' },
      });
      if (previous?.status === 'OPEN')
        throw new ActionError('Es besteht bereits eine offene Anfrage. Diese zuerst zurückziehen.');
      const request = await tx.request.create({
        data: {
          tenantId: g.tenantId,
          clientId: notice.clientId,
          title: 'Rückmeldung zu einem geprüften Bescheid',
          description: `${await readInstanzNameTx(tx, g.tenantId)} hat eine Entscheidung angefragt. Nur der ausgewählte Kontakt kann im Portalbereich Rückmeldungen antworten. Die Anfrage ersetzt keine Fristenkontrolle.`,
          createdByStaff: g.staffId,
        },
      });
      const snapshot = noticeDecisionSnapshot.parse({
        version: 1,
        title: `${domainLabel(NOTICE_KIND_LABELS, notice.kind)} ${notice.period}`,
        explanation: parsed.data.explanation,
        noticeUpdatedAt: notice.updatedAt.toISOString(),
        documentId: document.id,
        documentVersionId: version.id,
        documentSha256: Buffer.from(version.sha256).toString('hex'),
        assessedAmount: notice.assessedAmount?.toString() ?? null,
        appealDeadline: notice.appealDeadline.toISOString(),
      });
      const invitation = await tx.clientInteraction.create({
        data: {
          tenantId: g.tenantId,
          clientId: notice.clientId,
          contactId: contact.id,
          kind: 'NOTICE',
          revision: (previous?.revision ?? 0) + 1,
          sourceId: notice.id,
          requestId: request.id,
          snapshot,
          expiresAt,
          createdByStaff: g.staffId,
        },
      });
      await audit(tx, g, {
        action: 'notice.decision.invited',
        resourceType: 'client_interaction',
        resourceId: invitation.id,
        after: {
          noticeId: notice.id,
          documentVersionId: version.id,
          revision: invitation.revision,
        },
      });
      // MAIL-OUTBOX-001 / TAX-NOTICE-DECISION-001: dieselbe Mail wie jede Anforderung.
      await enqueueRequestOpenedMailTx(tx, request);
    },
    { module: 'noticeDecisions', revalidate: '/staff/interactions' },
  );
  if (result.ok) kickMailOutboxDelivery();
  return result;
}

/**
 * Geprüfte Bescheide bzw. Workflows eines Mandanten und seine aktiven Kontakte.
 * Bewusst ohne Obergrenze: Ein einzelner Mandant bleibt überschaubar, und jeder
 * ältere Vorgang muss wählbar sein. Laufende Workflows stehen vor abgeschlossenen.
 */
export async function loadInteractionSourcesAction(
  source: 'notice' | 'workflow',
  clientId: string,
) {
  const parsed = z
    .object({ source: z.enum(['notice', 'workflow']), clientId: z.string().uuid() })
    .safeParse({ source, clientId });
  if (!parsed.success) return { ok: false, error: 'Auswahl prüfen.', choice: undefined };
  const isNotice = parsed.data.source === 'notice';
  return withStaff(
    async (tx, g) => {
      const { clientId } = parsed.data;
      await assertModuleEnabledTx(tx, g.tenantId, isNotice ? 'taxNotices' : 'workflows');
      await assertClientAccessTx(tx, g.session, clientId);
      const contacts = await tx.clientContact.findMany({
        where: { clientId, active: true },
        select: { id: true, fullName: true },
        orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
      });
      const sources = isNotice
        ? await reviewedNoticesTx(tx, clientId)
        : await feedbackWorkflowsTx(tx, clientId);
      return { choice: { sources, contacts } };
    },
    { module: isNotice ? 'noticeDecisions' : 'feedbackSurveys' },
  );
}

async function reviewedNoticesTx(tx: TxClient, clientId: string) {
  const notices = await tx.taxNotice.findMany({
    where: { clientId, status: 'GEPRUEFT' },
    select: { id: true, kind: true, period: true, noticeDate: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
  });
  // Das Datum unterscheidet einen Änderungsbescheid vom ursprünglichen.
  return notices.map((notice) => ({
    id: notice.id,
    label: `${domainLabel(NOTICE_KIND_LABELS, notice.kind)} ${notice.period} vom ${fmtDateShort(notice.noticeDate)}`,
  }));
}

const WORKFLOW_STATUS_LABELS = {
  ACTIVE: 'laufend',
  PAUSED: 'pausiert',
  COMPLETED: 'abgeschlossen',
  CANCELLED: 'abgebrochen',
} as const;

async function feedbackWorkflowsTx(tx: TxClient, clientId: string) {
  const workflows = await tx.workflowInstance.findMany({
    where: { clientId, status: { in: ['ACTIVE', 'PAUSED', 'COMPLETED'] } },
    select: { id: true, name: true, status: true, feedbackContactId: true },
    orderBy: [{ startedAt: 'desc' }, { id: 'asc' }],
  });
  const running = workflows.filter((workflow) => workflow.status !== 'COMPLETED');
  const completed = workflows.filter((workflow) => workflow.status === 'COMPLETED');
  return [...running, ...completed].map((workflow) => ({
    id: workflow.id,
    label: `${workflow.name} (${WORKFLOW_STATUS_LABELS[workflow.status]}${workflow.feedbackContactId ? ', Feedback eingerichtet' : ''})`,
  }));
}

export async function configureFeedbackAction(data: FormData) {
  const parsed = z
    .object({ instanceId: z.string().uuid(), contactId: z.string().uuid() })
    .safeParse(formEntries(data));
  if (!parsed.success) return { ok: false, error: 'Workflow und Kontakt auswählen.' };
  return withStaff(
    async (tx, g) => {
      await assertModuleEnabledTx(tx, g.tenantId, 'workflows');
      // CLIENT-FEEDBACK-001 / WORKFLOW-LIFECYCLE-001: Auswahl und Abschluss
      // teilen denselben Parent-Lock. Ein bereits parallel erfolgter Abschluss
      // muss vor der Entscheidung zwischen Vormerkung und Einladung sichtbar sein.
      await lockWorkflowInstanceTx(tx, parsed.data.instanceId);
      const workflow = await tx.workflowInstance.findUnique({
        where: { id: parsed.data.instanceId },
      });
      if (!workflow) throw new ActionError('Workflow nicht gefunden.');
      await assertClientAccessTx(tx, g.session, workflow.clientId);
      const contact = await tx.clientContact.findFirst({
        where: { id: parsed.data.contactId, clientId: workflow.clientId, active: true },
      });
      if (!contact) throw new ActionError('Kontakt gehört nicht zum Mandanten.');
      if (workflow.status === 'COMPLETED')
        await createFeedbackInvitationTx(tx, g, workflow.id, contact.id);
      else if (workflow.status === 'ACTIVE' || workflow.status === 'PAUSED')
        await tx.workflowInstance.update({
          where: { id: workflow.id },
          data: { feedbackContactId: contact.id },
        });
      else throw new ActionError('Abgebrochene Workflows können kein Feedback auslösen.');
      await audit(tx, g, {
        action: 'feedback.configured',
        resourceType: 'workflow_instance',
        resourceId: workflow.id,
        after: { contactId: contact.id },
      });
    },
    { module: 'feedbackSurveys', revalidate: '/staff/interactions' },
  );
}

export async function reviewInteractionAction(data: FormData) {
  const parsed = parseFormData(z.object({ id: z.string().uuid(), revoke: formFlag('1') }), data, {
    absentAsNull: true,
    errorMessage: 'Ungültiger Vorgang.',
  });
  if (!parsed.ok) return parsed;
  const { revoke } = parsed.data;
  return withStaff(
    async (tx, g) => {
      // Dieselbe Sperre wie die Antwort im Portal: Eine zeitgleiche Antwort oder
      // Sichtung ist vor der Statusprüfung sichtbar und wird nicht überschrieben.
      await tx.$queryRaw`SELECT id FROM client_interaction WHERE id=${parsed.data.id}::uuid FOR UPDATE`;
      const row = await tx.clientInteraction.findUnique({ where: { id: parsed.data.id } });
      if (!row) throw new ActionError('Vorgang nicht gefunden.');
      await assertModuleEnabledTx(
        tx,
        g.tenantId,
        row.kind === 'NOTICE' ? 'noticeDecisions' : 'feedbackSurveys',
      );
      await assertClientAccessTx(tx, g.session, row.clientId);
      if (revoke && row.status !== 'OPEN')
        throw new ActionError('Nur offene Anfragen können zurückgezogen werden.');
      if (!revoke && row.status !== 'RESPONDED')
        throw new ActionError('Es liegt noch keine Antwort vor.');
      if (!revoke && row.reviewedAt)
        throw new ActionError('Die Prüfung dieser Antwort ist bereits dokumentiert.');
      await tx.clientInteraction.update({
        where: { id: row.id },
        data: revoke
          ? { status: 'REVOKED' }
          : { reviewedAt: new Date(), reviewedByStaff: g.staffId },
      });
      await closeRequestsTx(tx, g, [row.requestId]);
      await audit(tx, g, {
        action: revoke ? 'interaction.revoked' : 'interaction.reviewed',
        resourceType: 'client_interaction',
        resourceId: row.id,
        after: { kind: row.kind },
      });
    },
    { revalidate: '/staff/interactions' },
  );
}
