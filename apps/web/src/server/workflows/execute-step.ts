// =============================================================================
// executeWorkflowStep
//
// Stößt einen Workflow-Schritt an, abhängig von seinem `kind`. Wird vom
// "Anstoßen"-Button auf der Workflow-Detail-Seite gerufen. Nebeneffekte je
// nach Typ:
//
//   TASK             → markiert das Item sofort als done.
//   DOCUMENT_UPLOAD  → nur „angestoßen“; erledigt wird er nach dem Upload durch Abhaken.
//   CLIENT_REQUEST   → erzeugt eine Anforderung mit Vorgabe-Inhalt und stellt
//                      die Mandanten-Mail in den Versand.
//                      Item bleibt offen, bis die Anforderung geschlossen
//                      wird (DB-Trigger setzt dann doneAt).
//   CLIENT_FORM      → erzeugt FormSubmission + verlinkte Anforderung samt Mail.
//                      Item bleibt offen, bis Mandant Submission abschickt.
//   CLIENT_EMAIL     → beansprucht den Schritt, schickt E-Mail an alle aktiven
//                      Portal-Kontakte und markiert ihn erst nach bestätigtem
//                      Versand als done. Bei unklarem Ausgang sendet erst eine
//                      ausdrückliche Bestätigung erneut (resendUncertain).
//   N8N_TRIGGER      → nur n8nEvent feuern, dann done.
//
// Zusätzlich: wenn `n8nEvent` gesetzt ist, wird IMMER ein Webhook gefeuert
// (egal welcher Kind). So kann eine Kanzlei z. B. einen `TASK`-Schritt
// trotzdem für eine externe Automation nutzen. TASK und DOCUMENT_UPLOAD haben in
// der Oberfläche kein Anstoßen; ihr Ereignis löst dort das Abhaken aus
// (clients/[id]/workflows/actions.ts, gemeinsamer Weg in n8n-dispatch.ts).
// =============================================================================

import {
  readBooleanTenantModules,
  withSystemContext,
  withTenantContext,
  type TxClient,
} from '@taxtronik/db';
import { lockWorkflowItemTx } from '@taxtronik/db/workflow-lifecycle';
import type { Prisma } from '@prisma/client';
import { evidenceService } from '@/server/container';
import { availableArticleIdsTx, MAX_ARTICLE_LINKS } from '@/server/knowledge/article-links';
import { plainTextBody, renderTemplate } from '@/server/mail/dispatch';
import { kickMailOutboxDelivery } from '@/server/mail/outbox';
import { leseInstanzNameTx } from '@taxtronik/db/instanz-name';
import { sendMail } from '@/server/mail/send';
import { enqueueRequestOpenedMailTx } from '@/server/requests/opened-mail';
import { GRENZFELDER, vorlagenfehler } from '@/server/forms/zahlen-und-grenzen';
import { renderSafeMarkdown } from '@taxtronik/mail/markdown';
import { mailFehlerVermerk, versandausgangUnklar } from '@taxtronik/mail/mail-fehler';
import { berlinWallClockAfterDays, berlinWallClockToUtc } from '@/lib/fmt';
import { STEP_CLAIM_STALE_MS } from '@/lib/workflow-step-state';
import { log } from '@/server/logger';
import type { N8nEnqueueResult } from '@/server/n8n/outbox';
import {
  emitN8nDispatch,
  n8nHandedOff,
  prepareN8nDispatchTx,
  recordN8nHandoffTx,
  type N8nDispatchJob,
} from './n8n-dispatch';

/** CAS-Konflikt beim Abschluss eines n8n-Schritts — Rollback-Signal statt Fehlertext (F-03). */
class N8nTriggerFinalizeConflictError extends Error {}

export interface ExecuteResult {
  ok: boolean;
  error?: string;
  /** Was an Folge-Artefakten erzeugt wurde, für UI-Feedback */
  createdRequestId?: string;
  createdSubmissionId?: string;
  /** True wenn das Item nach dem Run als erledigt markiert wurde */
  itemMarkedDone?: boolean;
}

export interface ExecuteOpts {
  tenantId: string;
  staffId: string;
  itemId: string;
  /** Bewusst erneuter Versand an Empfänger mit unklarem Ausgang (CLIENT_EMAIL). */
  resendUncertain?: boolean;
}

interface MailJob {
  recipientId: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

interface RecipientSnapshot {
  itemId: string;
  recipientEmail: string;
  recipientName: string;
  subject: string;
  bodyText: string;
  bodyHtml: string;
}

interface ClientEmailStepOpts {
  tx: TxClient;
  tenantId: string;
  staffId: string;
  itemId: string;
  resendUncertain: boolean;
  clientId: string;
  itemTitle: string;
  startedAt: Date | null;
  config: Record<string, unknown>;
}

interface ClientEmailPreparation {
  result: ExecuteResult;
  mailJobs: MailJob[];
  claimedAt: Date | null;
}

function hasActiveExecutionClaim(kind: string, startedAt: Date | null): boolean {
  if (!startedAt) return false;
  if (kind === 'CLIENT_EMAIL' || kind === 'N8N_TRIGGER') {
    return startedAt.getTime() > Date.now() - STEP_CLAIM_STALE_MS;
  }
  return true;
}

function executionBlockReason(item: {
  kind: string;
  startedAt: Date | null;
  doneAt: Date | null;
  instance: { status: string };
}): string | null {
  if (item.instance.status !== 'ACTIVE')
    return 'Workflow zuerst ausdrücklich fortsetzen oder wiederherstellen.';
  if (item.doneAt) return 'Schritt ist bereits erledigt.';
  if (hasActiveExecutionClaim(item.kind, item.startedAt))
    return 'Schritt wurde bereits angestoßen.';
  return null;
}

async function claimWorkflowItem(
  tx: TxClient,
  itemId: string,
  claimedAt: Date,
  staleAfterMs?: number,
): Promise<boolean> {
  const staleBefore = staleAfterMs ? new Date(claimedAt.getTime() - staleAfterMs) : null;
  const claim = await tx.workflowItem.updateMany({
    where: {
      id: itemId,
      doneAt: null,
      ...(staleBefore
        ? { OR: [{ startedAt: null }, { startedAt: { lte: staleBefore } }] }
        : { startedAt: null }),
    },
    data: { startedAt: claimedAt },
  });
  return claim.count === 1;
}

function versandUnklarMeldung(unklar: number, gesamt: number): string {
  return (
    `Versand an ${unklar} von ${gesamt} Adressen unklar: Die E-Mail wurde möglicherweise bereits ` +
    'zugestellt. Bitte prüfen und den erneuten Versand ausdrücklich bestätigen.'
  );
}

type VorlagenErgebnis<T> = { ok: true; vorlage: T } | { ok: false; error: string };

/** Der Inhalt eines angelegten Schritts lässt sich nicht mehr bearbeiten. */
const SCHRITT_ERSETZEN = 'Bitte den Schritt ohne Ausführung erledigen und neu anlegen.';

/**
 * WORKFLOW-LIFECYCLE-001: Eine gelöschte oder deaktivierte Vorlage weist den
 * Schritt vor dem Anstoßen ab. Die Inline-Felder neben einer Vorlagen-ID sind
 * leer und ergäben eine Nachricht ohne Inhalt.
 */
function nutzbareVorlage<T extends { name: string; active: boolean }>(
  art: string,
  vorlage: T | null,
): VorlagenErgebnis<T> {
  if (!vorlage) {
    return {
      ok: false,
      error: `Die ${art} dieses Schritts existiert nicht mehr. ${SCHRITT_ERSETZEN}`,
    };
  }
  if (!vorlage.active) {
    return {
      ok: false,
      error: `Die ${art} „${vorlage.name}“ ist deaktiviert. Bitte zuerst wieder aktivieren lassen.`,
    };
  }
  return { ok: true, vorlage };
}

async function buildRecipientSnapshots(
  opts: ClientEmailStepOpts,
): Promise<{ ok: true; snapshots: RecipientSnapshot[] } | { ok: false; error: string }> {
  const { tx, tenantId, itemId, clientId, itemTitle, config } = opts;
  const emailTemplateId =
    typeof config['emailTemplateId'] === 'string' ? config['emailTemplateId'] : null;
  let subjectTpl = String(config['subject'] ?? itemTitle);
  let bodyTpl = String(config['bodyMd'] ?? '');
  if (emailTemplateId) {
    const template = nutzbareVorlage(
      'E-Mail-Vorlage',
      await tx.emailTemplate.findUnique({
        where: { id: emailTemplateId },
        select: { name: true, active: true, subject: true, bodyMd: true },
      }),
    );
    if (!template.ok) return template;
    subjectTpl = template.vorlage.subject;
    bodyTpl = template.vorlage.bodyMd;
  }

  const client = await tx.client.findUnique({
    where: { id: clientId },
    select: { name: true },
  });
  const contacts = await tx.clientContact.findMany({
    where: { clientId, active: true, notificationsEnabled: true, email: { not: '' } },
    orderBy: { id: 'asc' },
    select: { email: true, fullName: true },
  });
  if (contacts.length === 0) {
    return {
      ok: false,
      error: 'Mandant hat keinen aktiven Portal-Kontakt mit E-Mail-Opt-in.',
    };
  }
  // E21: {{tenant.name}} wie im zentralen Mail-Versand (packages/mail).
  const instanzName = await leseInstanzNameTx(tx, tenantId);

  const snapshots = contacts.map((contact) => {
    const vars = {
      contact: { fullName: contact.fullName, email: contact.email },
      client: { name: client?.name ?? '' },
      tenant: { name: instanzName },
      step: { title: itemTitle },
    };
    // Wie im zentralen Versand (packages/mail): eingesetzte Werte bleiben Text.
    const bodyMd = renderTemplate(bodyTpl, vars, { forMarkdown: true });
    return {
      itemId,
      recipientEmail: contact.email,
      recipientName: contact.fullName,
      subject: renderTemplate(subjectTpl, vars),
      bodyText: plainTextBody(bodyMd),
      bodyHtml: renderSafeMarkdown(bodyMd),
    };
  });
  if (snapshots.some((mail) => !mail.subject.trim() || !mail.bodyText.trim())) {
    const abhilfe = emailTemplateId ? 'Bitte die Vorlage prüfen.' : SCHRITT_ERSETZEN;
    return { ok: false, error: `Die E-Mail braucht Betreff und Text. ${abhilfe}` };
  }
  return { ok: true, snapshots };
}

async function prepareClientEmail(opts: ClientEmailStepOpts): Promise<ClientEmailPreparation> {
  const { tx, tenantId, staffId, itemId, resendUncertain } = opts;
  const abgewiesen = (error: string): ClientEmailPreparation => ({
    result: { ok: false, error },
    mailJobs: [],
    claimedAt: null,
  });
  const recipientCount = await tx.workflowEmailRecipient.count({ where: { itemId } });
  let recipientSnapshots: RecipientSnapshot[] = [];

  // Die Empfängerliste und der gerenderte Inhalt werden nur beim ersten
  // Anstoßen eingefroren. Retries verwenden exakt diese dauerhaften
  // Snapshots und überspringen bereits erfolgreich versendete Reihen.
  if (recipientCount === 0) {
    // Vor den dauerhaften Empfängerreihen versendet: nicht noch einmal senden.
    if (opts.startedAt) return abgewiesen('Schritt wurde bereits angestoßen.');
    const snapshotResult = await buildRecipientSnapshots(opts);
    if (!snapshotResult.ok) return abgewiesen(snapshotResult.error);
    recipientSnapshots = snapshotResult.snapshots;
  }

  // MAIL-OUTBOX-001: Ohne laufenden Versand (geprüft in executionBlockReason)
  // steht `claimedAt` einer nicht versendeten Reihe für einen Versuch mit
  // unklarem Ausgang. Ihn wiederholt nur eine ausdrückliche Bestätigung.
  const uncertainCount = await tx.workflowEmailRecipient.count({
    where: { itemId, sentAt: null, claimedAt: { not: null } },
  });
  const unsentCount = await tx.workflowEmailRecipient.count({ where: { itemId, sentAt: null } });
  if (uncertainCount > 0 && uncertainCount === unsentCount && !resendUncertain) {
    return abgewiesen(versandUnklarMeldung(uncertainCount, recipientCount));
  }

  const claimedAt = new Date();
  if (!(await claimWorkflowItem(tx, itemId, claimedAt, STEP_CLAIM_STALE_MS))) {
    return abgewiesen('E-Mail-Versand läuft bereits oder wurde abgeschlossen.');
  }

  if (recipientSnapshots.length > 0) {
    await tx.workflowEmailRecipient.createMany({ data: recipientSnapshots, skipDuplicates: true });
  }
  await tx.workflowEmailRecipient.updateMany({
    where: { itemId, sentAt: null, ...(resendUncertain ? {} : { claimedAt: null }) },
    data: { claimedAt, attemptCount: { increment: 1 }, lastError: null },
  });
  if (resendUncertain && uncertainCount > 0) {
    await evidenceService.record(tx, {
      tenantId,
      actorType: 'STAFF',
      actorId: staffId,
      action: 'workflow.item.email_resend',
      resourceType: 'workflow_item',
      resourceId: itemId,
      after: { recipientCount: uncertainCount },
    });
  }
  const pendingRecipients = await tx.workflowEmailRecipient.findMany({
    where: { itemId, sentAt: null, claimedAt },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      recipientEmail: true,
      subject: true,
      bodyText: true,
      bodyHtml: true,
    },
  });
  return {
    result: { ok: true },
    mailJobs: pendingRecipients.map((recipient) => ({
      recipientId: recipient.id,
      to: recipient.recipientEmail,
      subject: recipient.subject,
      text: recipient.bodyText,
      html: recipient.bodyHtml,
    })),
    claimedAt,
  };
}

async function recordImmediateExecutionEvidence(opts: {
  tx: TxClient;
  tenantId: string;
  staffId: string;
  itemId: string;
  kind: string;
  n8nEvent: string | null;
  result: ExecuteResult;
}): Promise<void> {
  const { tx, tenantId, staffId, itemId, kind, n8nEvent, result } = opts;
  if (kind === 'CLIENT_EMAIL' || kind === 'N8N_TRIGGER') return;

  await evidenceService.record(tx, {
    tenantId,
    actorType: 'STAFF',
    actorId: staffId,
    action: 'workflow.item.execute',
    resourceType: 'workflow_item',
    resourceId: itemId,
    after: {
      kind,
      markedDone: result.itemMarkedDone ?? false,
      createdRequestId: result.createdRequestId ?? null,
      createdSubmissionId: result.createdSubmissionId ?? null,
      n8nEvent,
    },
  });
}

/**
 * Übergibt eine Mail an SMTP und hält den Ausgang am Empfänger fest:
 * angenommen → `sentAt`; belegt nicht angenommen → `claimedAt` frei, erneutes
 * Anstoßen sendet wieder; alles andere → `claimedAt` bleibt, der Ausgang ist
 * unklar (MAIL-OUTBOX-001).
 *
 * Der Systemprozess verbucht den Ausgang: Ob die Person den Mandanten bearbeiten
 * darf, entschied der Claim. Entfällt ihr Zugriff während des Versands, sähe sie die
 * Zeile nicht mehr, und eine zugestellte Mail gälte als unklar. `claimedAt` bindet
 * die Verbuchung an genau diesen Versuch.
 */
async function deliverClientEmail(opts: {
  tenantId: string;
  job: MailJob;
  itemId: string;
  claimedAt: Date;
}): Promise<void> {
  const { tenantId, job, itemId, claimedAt } = opts;
  const vermerken = (data: Prisma.WorkflowEmailRecipientUpdateManyMutationInput) =>
    withSystemContext(tenantId, (tx) =>
      tx.workflowEmailRecipient.updateMany({
        where: { id: job.recipientId, itemId, sentAt: null, claimedAt },
        data,
      }),
    );
  const logFelder = { component: 'workflow-execute-step', itemId, recipientId: job.recipientId };

  try {
    await sendMail({
      to: job.to,
      subject: job.subject,
      text: job.text,
      html: job.html,
      tenantId,
    });
  } catch (error) {
    // RT3B-K-03 (MAIL-OUTBOX-001): Ein Fehler des Mail-Providers landet nur
    // als fester Vermerk (Klasse, Code, SMTP-Antwortcode) in Fehlerspalte
    // und Log, nie sein Text – er kann den Inhalt der Mail zurückgeben.
    const lastError = mailFehlerVermerk(error);
    const unklar = versandausgangUnklar(error);
    log.error({ ...logFelder, unklar, err: lastError }, 'CLIENT_EMAIL: Versand fehlgeschlagen');
    await vermerken(unklar ? { lastError } : { claimedAt: null, lastError }).catch(
      (persistError: unknown) => {
        log.error(
          { ...logFelder, err: (persistError as Error).message },
          'CLIENT_EMAIL: Empfängerfehler konnte nicht persistiert werden',
        );
      },
    );
    return;
  }

  // Der Mailserver hat die Mail. Scheitert nur noch die Bestätigung, bleibt der
  // Empfänger beansprucht und gilt als unklar – nie als nicht versendet.
  try {
    const persisted = await vermerken({ sentAt: new Date(), claimedAt: null, lastError: null });
    if (persisted.count !== 1) {
      throw new Error('Versandbestätigung konnte nicht eindeutig persistiert werden.');
    }
  } catch (error) {
    log.error(
      { ...logFelder, err: (error as Error).message },
      'CLIENT_EMAIL: Versandbestätigung konnte nicht gespeichert werden',
    );
  }
}

function versandFehlerMeldung(opts: { offen: number; unklar: number; gesamt: number }): string {
  const { offen, unklar, gesamt } = opts;
  const abgelehnt = offen - unklar;
  return [
    abgelehnt > 0
      ? `E-Mail an ${abgelehnt} von ${gesamt} Adressen nicht angenommen. Der Schritt bleibt offen und kann erneut angestoßen werden.`
      : null,
    unklar > 0 ? versandUnklarMeldung(unklar, gesamt) : null,
  ]
    .filter((satz) => satz !== null)
    .join(' ');
}

async function finalizeClientEmail(opts: {
  shouldRun: boolean;
  mailJobs: MailJob[];
  mailClaimedAt: Date | null;
  mailAuditN8nEvent: string | null;
  tenantId: string;
  staffId: string;
  itemId: string;
}): Promise<ExecuteResult | null> {
  const { shouldRun, mailJobs, mailClaimedAt, mailAuditN8nEvent, tenantId, staffId, itemId } = opts;
  if (!shouldRun || !mailClaimedAt) return null;

  await Promise.all(
    mailJobs.map((job) => deliverClientEmail({ tenantId, job, itemId, claimedAt: mailClaimedAt })),
  );

  // Als Systemprozess wie die Verbuchung oben; das Protokoll nennt die Person.
  return withSystemContext(tenantId, async (tx): Promise<ExecuteResult> => {
    const gesamt = await tx.workflowEmailRecipient.count({ where: { itemId } });
    const offen = await tx.workflowEmailRecipient.count({ where: { itemId, sentAt: null } });
    if (offen > 0) {
      const unklar = await tx.workflowEmailRecipient.count({
        where: { itemId, sentAt: null, claimedAt: { not: null } },
      });
      await tx.workflowItem.updateMany({
        where: { id: itemId, doneAt: null, startedAt: mailClaimedAt },
        data: { startedAt: null },
      });
      return { ok: false, error: versandFehlerMeldung({ offen, unklar, gesamt }) };
    }
    const claim = await tx.workflowItem.updateMany({
      where: { id: itemId, doneAt: null, startedAt: mailClaimedAt },
      data: { doneAt: new Date(), doneByStaff: staffId },
    });
    if (claim.count === 0) {
      return {
        ok: false,
        error:
          'E-Mail wurde versendet, der Workflow-Schritt konnte aber nicht abgeschlossen werden.',
      };
    }
    await evidenceService.record(tx, {
      tenantId,
      actorType: 'STAFF',
      actorId: staffId,
      action: 'workflow.item.execute',
      resourceType: 'workflow_item',
      resourceId: itemId,
      after: {
        kind: 'CLIENT_EMAIL',
        markedDone: true,
        recipientCount: gesamt,
        n8nEvent: mailAuditN8nEvent,
      },
    });
    return { ok: true, itemMarkedDone: true };
  });
}

type InteractionStepInput = ExecuteOpts & {
  clientId: string;
  config: Record<string, unknown>;
  formsEnabled: boolean;
  item: { title: string; description: string | null; wikiArticleIds: string[] };
};

/** Formularvorlage, die sich einem Mandanten zuweisen lässt (FORM-SCHEMA-SNAPSHOT-001). */
async function zuweisbaresFormularTx(
  tx: TxClient,
  formTemplateId: string,
  formsEnabled: boolean,
): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  if (!formsEnabled) return { ok: false, error: 'Das Formular-Modul ist deaktiviert.' };
  if (!formTemplateId) return { ok: false, error: 'Schritt enthält keine Formularvorlage.' };
  const formular = nutzbareVorlage(
    'Formularvorlage',
    await tx.formTemplate.findUnique({
      where: { id: formTemplateId },
      include: { fields: { select: GRENZFELDER, orderBy: { position: 'asc' } } },
    }),
  );
  if (!formular.ok) return formular;
  const mangel = vorlagenfehler(formular.vorlage.fields);
  return mangel ? { ok: false, error: mangel } : { ok: true, name: formular.vorlage.name };
}

async function executeClientRequest(
  tx: TxClient,
  input: InteractionStepInput,
): Promise<ExecuteResult> {
  const { tenantId, staffId, itemId, clientId, config, formsEnabled, item } = input;
  const result: ExecuteResult = { ok: true };
  // Vorlage hat Vorrang. Inline-Werte greifen nur, wenn keine Vorlage gewählt ist.
  const requestTemplateId =
    typeof config['requestTemplateId'] === 'string' ? config['requestTemplateId'] : null;
  let title = String(config['requestTitle'] ?? item.title);
  let description = String(config['requestDescription'] ?? item.description ?? '');
  let priority = (config['priority'] as 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT') ?? 'NORMAL';
  let dueAfterDays = typeof config['dueAfterDays'] === 'number' ? config['dueAfterDays'] : null;
  let formSubmissionId: string | null = null;
  let formTemplateId: string | null = null;
  let wikiArticleIds = item.wikiArticleIds;

  if (requestTemplateId) {
    const gefunden = nutzbareVorlage(
      'Anforderungsvorlage',
      await tx.requestTemplate.findUnique({ where: { id: requestTemplateId } }),
    );
    if (!gefunden.ok) return gefunden;
    const tpl = gefunden.vorlage;
    wikiArticleIds = [...wikiArticleIds, ...tpl.wikiArticleIds];
    title = tpl.title;
    description = tpl.description;
    priority = tpl.priority;
    if (tpl.dueAfterDays != null) dueAfterDays = tpl.dueAfterDays;
    formTemplateId = tpl.formTemplateId;
  }
  if (!title.trim()) {
    return {
      ok: false,
      error: requestTemplateId
        ? 'Die Anforderung enthält keinen Titel. Bitte die Vorlage prüfen.'
        : `Die Anforderung enthält keinen Titel. ${SCHRITT_ERSETZEN}`,
    };
  }

  if (formTemplateId) {
    const formular = await zuweisbaresFormularTx(tx, formTemplateId, formsEnabled);
    if (!formular.ok) return formular;
  }

  // Erst nach vollständiger Vorlagenvalidierung atomar beanspruchen;
  // danach liegen Claim und Folgeartefakte in derselben Transaktion.
  if (!(await claimWorkflowItem(tx, itemId, new Date()))) {
    return { ok: false, error: 'Schritt wurde bereits angestoßen.' };
  }

  if (formTemplateId) {
    const sub = await tx.formSubmission.create({
      data: {
        tenantId,
        templateId: formTemplateId,
        clientId,
        name: title,
        workflowItemId: itemId,
        createdByStaff: staffId,
      },
    });
    formSubmissionId = sub.id;
    result.createdSubmissionId = sub.id;
  }

  // Kalendertage in Kanzleizeit wie die Vorbelegung der Anforderungsmaske.
  const dueAt =
    dueAfterDays != null
      ? berlinWallClockToUtc(berlinWallClockAfterDays(new Date(), dueAfterDays))
      : null;

  const req = await tx.request.create({
    data: {
      tenantId,
      clientId,
      title,
      description,
      priority,
      dueAt,
      workflowItemId: itemId,
      formSubmissionId,
      // KNOWLEDGE-CONTEXT-001: Inzwischen gelöschte Leitfäden entfallen.
      wikiArticleIds: (await availableArticleIdsTx(tx, wikiArticleIds)).slice(0, MAX_ARTICLE_LINKS),
      createdByStaff: staffId,
    },
  });
  if (formSubmissionId) {
    await tx.formSubmission.update({
      where: { id: formSubmissionId },
      data: { requestId: req.id },
    });
  }
  await enqueueRequestOpenedMailTx(tx, {
    id: req.id,
    tenantId,
    clientId,
    title,
    description,
    priority,
    dueAt,
  });
  result.createdRequestId = req.id;

  return result;
}

async function executeClientForm(
  tx: TxClient,
  input: InteractionStepInput,
): Promise<ExecuteResult> {
  const { tenantId, staffId, itemId, clientId, config, formsEnabled } = input;
  const result: ExecuteResult = { ok: true };
  const formTemplateId = String(config['formTemplateId'] ?? '');
  const formular = await zuweisbaresFormularTx(tx, formTemplateId, formsEnabled);
  if (!formular.ok) return formular;

  if (!(await claimWorkflowItem(tx, itemId, new Date()))) {
    return { ok: false, error: 'Schritt wurde bereits angestoßen.' };
  }

  const sub = await tx.formSubmission.create({
    data: {
      tenantId,
      templateId: formTemplateId,
      clientId,
      name: formular.name,
      workflowItemId: itemId,
      createdByStaff: staffId,
    },
  });
  const title = String(config['requestTitle'] ?? '').trim() || `Formular: ${formular.name}`;
  const description = String(config['requestDescription'] ?? '');
  const req = await tx.request.create({
    data: {
      tenantId,
      clientId,
      title,
      description,
      priority: 'NORMAL',
      formSubmissionId: sub.id,
      workflowItemId: itemId,
      createdByStaff: staffId,
    },
  });
  await tx.formSubmission.update({
    where: { id: sub.id },
    data: { requestId: req.id },
  });
  await enqueueRequestOpenedMailTx(tx, {
    id: req.id,
    tenantId,
    clientId,
    title,
    description,
    priority: 'NORMAL',
    dueAt: null,
  });
  result.createdRequestId = req.id;
  result.createdSubmissionId = sub.id;

  return result;
}

export async function executeWorkflowStep(opts: ExecuteOpts): Promise<ExecuteResult> {
  const { tenantId, staffId, itemId } = opts;
  const ctx = { tenantId, actorId: staffId, actorType: 'STAFF' as const };

  // Befund 4: SMTP-Versand NICHT innerhalb der interaktiven Tx (15s-Timeout →
  // P2028-Risiko; Rollback NACH Versand = Doppelversand beim Retry). Der
  // Tx-Callback sammelt die fertig gerenderten Mails nur ein; verschickt wird
  // NACH dem Commit (gleiches Muster wie uploadExternalInvoiceAction).
  const mailJobs: MailJob[] = [];
  let mailClaimedAt: Date | null = null;
  let mailAuditN8nEvent: string | null = null;
  let n8nClaimedAt: Date | null = null;
  let executedKind: string | null = null;
  // M-N2: n8n-Events werden INNERHALB der Tx nur eingesammelt und erst NACH
  // dem Commit gefeuert. `emitN8nEvent` schreibt in einer eigenen
  // Transaktion — ein Feuern vor dem Commit würde bei Rollback ein Event für
  // eine nie existierende Anforderung zustellen bzw. der Worker könnte es vor
  // Sichtbarkeit des Commits verarbeiten (gleiches Muster wie mailJobs).
  const n8nEvents: N8nDispatchJob[] = [];

  const result: ExecuteResult = await withTenantContext(ctx, async (tx) => {
    const modules = await readBooleanTenantModules(tx, tenantId);
    if (!modules.workflows) {
      return { ok: false, error: 'Das Workflow-Modul ist deaktiviert.' };
    }
    await lockWorkflowItemTx(tx, itemId);
    const item = await tx.workflowItem.findUnique({
      where: { id: itemId },
      include: { instance: { select: { clientId: true, name: true, status: true } } },
    });
    if (!item) return { ok: false, error: 'Workflow-Schritt nicht gefunden.' };
    const blocked = executionBlockReason(item);
    if (blocked) return { ok: false, error: blocked };
    executedKind = item.kind;

    const clientId = item.instance.clientId;
    const config = (item.config as Record<string, unknown>) ?? {};
    const result: ExecuteResult = { ok: true };

    switch (item.kind) {
      case 'TASK': {
        // doneAt + startedAt in einem CAS-Write: zwei parallele Klicks können
        // nicht beide erfolgreich abschließen/auditieren.
        const taskClaimedAt = new Date();
        const taskDone = await tx.workflowItem.updateMany({
          where: { id: itemId, doneAt: null, startedAt: null },
          data: {
            startedAt: taskClaimedAt,
            doneAt: taskClaimedAt,
            doneByStaff: staffId,
          },
        });
        if (taskDone.count === 0) {
          return { ok: false, error: 'Schritt wurde bereits angestoßen.' };
        }
        result.itemMarkedDone = true;
        break;
      }

      case 'DOCUMENT_UPLOAD':
        // Erledigung läuft über den Upload-Flow — wir markieren das Item
        // hier nur als „angestoßen" (UI öffnet daraufhin den Upload-Dialog).
        if (!(await claimWorkflowItem(tx, itemId, new Date()))) {
          return { ok: false, error: 'Schritt wurde bereits angestoßen.' };
        }
        break;

      case 'CLIENT_REQUEST':
      case 'CLIENT_FORM': {
        const execute = item.kind === 'CLIENT_REQUEST' ? executeClientRequest : executeClientForm;
        const interaction = await execute(tx, {
          tenantId,
          staffId,
          itemId,
          clientId,
          config,
          formsEnabled: modules.forms,
          item,
        });
        if (!interaction.ok) return interaction;
        Object.assign(result, interaction);
        break;
      }

      case 'CLIENT_EMAIL': {
        const email = await prepareClientEmail({
          tx,
          tenantId,
          staffId,
          itemId,
          clientId,
          itemTitle: item.title,
          startedAt: item.startedAt,
          config,
          resendUncertain: opts.resendUncertain ?? false,
        });
        if (!email.result.ok) return email.result;
        mailJobs.push(...email.mailJobs);
        mailClaimedAt = email.claimedAt;
        mailAuditN8nEvent = item.n8nEvent;
        break;
      }

      case 'N8N_TRIGGER': {
        if (!item.n8nEvent) {
          return { ok: false, error: 'n8n-Schritt enthält kein Event.' };
        }
        const claimedAt = new Date();
        if (!(await claimWorkflowItem(tx, itemId, claimedAt, STEP_CLAIM_STALE_MS))) {
          return { ok: false, error: 'n8n-Schritt läuft bereits oder wurde abgeschlossen.' };
        }
        n8nClaimedAt = claimedAt;
        break;
      }
    }

    // n8n-Event einsammeln (für alle Kinds — wenn gesetzt); gefeuert wird nach
    // dem Commit (M-N2). Vorlagen- und Ad-hoc-Schritte validieren den Suffix
    // beim Speichern gemeinsam als [a-z][a-z0-9_-]{0,40}; dadurch ist
    // `workflow.step.${...}` im WorkflowStepN8nEvent-Template-Type.
    const n8nDispatch = await prepareN8nDispatchTx(tx, {
      tenantId,
      staffId,
      itemId,
      clientId,
      kind: item.kind,
      title: item.title,
      n8nEvent: item.n8nEvent,
      config,
      createdRequestId: result.createdRequestId,
      createdSubmissionId: result.createdSubmissionId,
    });
    if (n8nDispatch) n8nEvents.push(n8nDispatch);

    // CLIENT_EMAIL und N8N_TRIGGER werden erst nach dem bestätigten externen
    // Handoff auditiert/abgeschlossen. Bei WRITE_FAILED bleibt N8N retrybar.
    await recordImmediateExecutionEvidence({
      tx,
      tenantId,
      staffId,
      itemId,
      kind: item.kind,
      n8nEvent: item.n8nEvent,
      result,
    });

    return result;
  });

  // Die Mandanten-Mail zur Anforderung liegt seit dem Commit als Auftrag vor.
  if (result.ok && result.createdRequestId) kickMailOutboxDelivery();

  // Versand NACH dem Claim-Commit. Das Item wird erst dann erledigt, wenn alle
  // Empfänger erfolgreich an SMTP übergeben wurden. Bei einem Fehler wird der
  // Schritt wieder frei; unklare Ausgänge bleiben am Empfänger vermerkt.
  const mailResult = await finalizeClientEmail({
    shouldRun: result.ok,
    mailJobs,
    mailClaimedAt,
    mailAuditN8nEvent,
    tenantId,
    staffId,
    itemId,
  });
  if (mailResult) {
    if (!mailResult.ok) return mailResult;
    result.itemMarkedDone = true;
  }

  // n8n-Events erst nach erfolgreichem Fachabschluss feuern. Bei CLIENT_EMAIL
  // bedeutet das ausdrücklich: erst nach bestätigtem Mailversand.
  let emittedN8n: N8nEnqueueResult[] = [];
  if (result.ok) {
    emittedN8n = await Promise.all(n8nEvents.map((event) => emitN8nDispatch(event, tenantId)));
    await Promise.all(
      n8nEvents.map((event, index) => {
        const emitted = emittedN8n[index]!;
        // Für N8N_TRIGGER bilden Dispatch-Handoff, fachlicher Abschluss und
        // Evidence unten eine einzige Transaktion. So bleibt bei einem Crash
        // entweder alles pending (Worker-Recovery) oder alles abgeschlossen.
        if (n8nHandedOff(emitted) && executedKind === 'N8N_TRIGGER') return Promise.resolve(true);
        return withSystemContext(tenantId, (tx) =>
          recordN8nHandoffTx(tx, event, tenantId, emitted),
        );
      }),
    );
  }

  if (executedKind === 'N8N_TRIGGER' && n8nClaimedAt) {
    const failedHandoff = emittedN8n.find((event) => !n8nHandedOff(event));
    if (failedHandoff) {
      await withSystemContext(tenantId, (tx) =>
        tx.workflowItem.updateMany({
          where: { id: itemId, doneAt: null, startedAt: n8nClaimedAt },
          data: { startedAt: null },
        }),
      );
      return {
        ok: false,
        error:
          failedHandoff.error ??
          'Die Übergabe an n8n ist fehlgeschlagen. Der Schritt bleibt offen.',
      };
    }

    const n8nEvent = n8nEvents[0];
    const emitted = emittedN8n[0];
    if (!n8nEvent || !emitted) {
      return { ok: false, error: 'n8n-Schritt enthält keinen dauerhaften Dispatch.' };
    }

    const completed = await withSystemContext(tenantId, async (tx) => {
      // Gleiche Lock-Reihenfolge wie der Worker: erst Dispatch, dann Item.
      // Gewinnt der Worker, sehen wir danach bereits doneAt und behandeln den
      // deduplizierten Abschluss idempotent als Erfolg.
      if (!(await recordN8nHandoffTx(tx, n8nEvent, tenantId, emitted))) {
        const current = await tx.workflowItem.findUnique({
          where: { id: itemId },
          select: { doneAt: true },
        });
        return Boolean(current?.doneAt);
      }

      const done = await tx.workflowItem.updateMany({
        where: { id: itemId, doneAt: null, startedAt: n8nClaimedAt },
        data: { doneAt: new Date(), doneByStaff: n8nEvent.actorStaffId },
      });
      if (done.count !== 1) {
        const current = await tx.workflowItem.findUnique({
          where: { id: itemId },
          select: { doneAt: true },
        });
        if (current?.doneAt) return true;
        throw new N8nTriggerFinalizeConflictError();
      }
      await evidenceService.record(tx, {
        tenantId,
        actorType: 'STAFF',
        actorId: n8nEvent.actorStaffId,
        action: 'workflow.item.execute',
        resourceType: 'workflow_item',
        resourceId: itemId,
        after: {
          kind: 'N8N_TRIGGER',
          markedDone: true,
          n8nEvent: n8nEvent.event,
          n8nOutboxId: emitted.eventId,
          n8nStatus: emitted.status,
        },
      });
      return true;
    }).catch((error: unknown) => {
      if (error instanceof N8nTriggerFinalizeConflictError) return false;
      throw error;
    });
    if (!completed) {
      return {
        ok: false,
        error: 'n8n-Event wurde persistiert, der Workflow-Schritt aber nicht abgeschlossen.',
      };
    }
    result.itemMarkedDone = true;
  }

  return result;
}
