// =============================================================================
// Mail-Outbox-Zustellung — Kern des Jobs mail-outbox-deliver (Review-Befund F-08)
//
// Die Web-App schreibt Versandaufträge im fachlichen Commit (mail_outbox) und
// stößt diesen Job danach an; ein Minutentakt holt verlorene Anstöße und
// fällige Wiederholungen nach. Der Zustandsautomat folgt dem bewährten Pfad
// der Steuertermin-Benachrichtigungen (tax-deadline-notification.ts):
//
//   - SENDING ist ein fail-closed In-Flight-Claim (CAS vor jedem externen I/O).
//     Stirbt der Prozess nach einer möglichen Provider-Annahme, wird nach
//     30 Minuten nicht erneut gesendet, sondern UNKNOWN eskaliert.
//   - Nur eindeutig gescheiterte Versuche ohne angenommenen Empfänger werden
//     wiederholt (RETRY_PENDING, exponentieller Backoff, höchstens sechs
//     Versuche wie die n8n-Zustellung); danach FAILED. Eindeutig ist eine
//     ausdrückliche Provider-Ablehnung, ein Fehler beim Vorbereiten von Auftrag
//     oder Mail, (A7) eine nicht lesbare oder ungültige SMTP-Konfiguration der
//     Kanzlei und ein Mailserver, zu dem keine gesicherte Verbindung zustande
//     kam (Namensauflösung, Verbindungsaufbau, abgelehntes Zertifikat) — außer
//     der Ablehnung alles, bevor Anmeldung und Nachricht gesendet sind.
//     Läuft die Virenprüfung eines Anhangs noch, wartet der Auftrag bis zu
//     24 Stunden, ohne dass ein Versuch zählt; hat sie ihn nicht freigegeben,
//     endet er sofort als FAILED. Gezählt wird die eingeplante Wartezeit
//     (scan_wait_minutes); steht der Worker, läuft die Frist nicht weiter.
//   - Unklarer Ausgang (UNKNOWN) und Teilzustellung (PARTIAL_FAILURE) werden
//     wegen des Doppelversandrisikos nie automatisch wiederholt.
//   - Aufträge an die Betreuung (CLIENT_STAFF) nennen keinen Empfänger. Der Job ersetzt sie
//     vorher durch Aufträge je Person (./taxone-rueckfrage.ts); hier bleiben sie liegen.
//   - FAILED, UNKNOWN und PARTIAL_FAILURE erzeugen eine Kanzlei-Benachrichtigung
//     (SYSTEM_MAIL_FAILED) am Vorgang. Sie schließt sich, sobald eine spätere
//     Mail zum Vorgang angenommen oder verworfen ist und kein Auftrag mehr
//     gescheitert ist (outbox-hint.ts). NO_RECIPIENT (kein bestätigter Kontakt
//     mit Benachrichtigungen) bleibt wie bisher ohne Mail und ohne Hinweis,
//     ist aber am Vorgang sichtbar.
//   - Vor jedem Versuch (auch jedem Retry) prüft der Claim in derselben
//     Tenant-Transaktion, ob die Mail noch gewollt ist
//     (checkMailOutboxRelevanceTx: zurückgezogene Einladung, abgesagter
//     Termin, geschlossene Anforderung, ...). Sonst endet der Auftrag ohne
//     SMTP-Kontakt als SKIPPED mit Begründung in last_error, ohne
//     Kanzlei-Benachrichtigung.
//
// Ein n8n-Ereignis der Mail trägt den Dedupe-Schlüssel des Auftrags; ein
// Retry erzeugt deshalb kein zweites Ereignis. Mit dem Terminalstatus werden
// Payload (Empfänger, Variablen, Anhangsverweise) und geheime Variablen
// entfernt — außer bei FAILED und UNKNOWN: Dort bleiben sie für „Erneut
// senden" (C4, app.mail_outbox_resend) erhalten und werden nach
// MAIL_OUTBOX_RESEND_WINDOW_DAYS ab Eskalation, bei anonymisiertem Mandanten
// sofort entfernt. Mitteilungen des Tax-CMS (TCMS Stufe 4) verlieren beides mit
// jedem Endstatus; für sie gibt es keinen Neuversand.
// =============================================================================

import type { Prisma } from '@prisma/client';
import type {
  ContactDispatchOptions,
  ContactNotificationResult,
  DispatchOptions,
  MailAttachment,
  TemplateMailResult,
} from '@taxtronik/mail';
import {
  checkMailOutboxRelevanceTx,
  MAIL_OUTBOX_NO_RESEND_RESOURCE_TYPES,
  MAIL_OUTBOX_PURPOSE_LABELS,
  mailOutboxDispatch,
  mailOutboxHintResource,
  mailOutboxSkipVermerk,
  parseMailOutboxPayload,
  resolveMailOutboxHintTx,
  type MailOutboxDispatch,
  type MailOutboxPurpose,
  type OutboxAttachmentRef,
} from '@taxtronik/mail/outbox';
import { openMailOutboxSecretVars } from '@taxtronik/mail/outbox-secrets';
import { versandVorSmtpAbgebrochen } from '@taxtronik/mail/mail-fehler';
import { isDatabaseError } from '@taxtronik/db/database-error';
import type { NotifyInput } from '../notify';
import { TenantRun } from '../tenant-run';

/** Wie DELIVERY_JOB_OPTIONS der n8n-Zustellung: sechs Versuche, Basis 60 s. */
export const MAIL_OUTBOX_MAX_ATTEMPTS = 6;
const RETRY_BASE_DELAY_MS = 60_000;
/** So lange wartet ein Auftrag insgesamt auf die Virenprüfung seines Anhangs. */
const SCAN_WAIT_HOURS = 24;
const SCAN_WAIT_MAX_DELAY_MINUTES = 15;
/** Wie die Steuertermin-Benachrichtigung: danach gilt ein Claim als abgebrochen. */
export const MAIL_OUTBOX_IN_FLIGHT_TIMEOUT_MS = 30 * 60_000;
/**
 * C4: So lange nach der Eskalation bleibt der Inhalt eines FAILED- oder
 * UNKNOWN-Auftrags für „Erneut senden" erhalten. Offene Betriebsentscheidung;
 * der Wert hält die Aufbewahrung kurz und deckt übliche Abwesenheiten ab.
 */
export const MAIL_OUTBOX_RESEND_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;
const DEFAULT_BATCH_SIZE = 25;

type Db = Prisma.TransactionClient;

export interface MailOutboxDeliveryDeps {
  /** Owner-Client (BYPASSRLS) für den mandantenübergreifenden Scan. */
  db: Pick<Db, 'mailOutbox'>;
  /** Tenant-Transaktion für Statuswechsel samt Kanzlei-Benachrichtigung. */
  runAtomic: <T>(tenantId: string, fn: (tx: Db) => Promise<T>) => Promise<T>;
  sendTemplateMail: (options: DispatchOptions) => Promise<TemplateMailResult>;
  notifyClientContacts: (options: ContactDispatchOptions) => Promise<ContactNotificationResult>;
  loadAttachment: (input: {
    tenantId: string;
    clientId: string;
    ref: OutboxAttachmentRef;
  }) => Promise<MailAttachment>;
  notifyStaff: (tx: Db, input: NotifyInput) => Promise<unknown>;
  log: {
    info(obj: Record<string, unknown>, msg: string): void;
    warn(obj: Record<string, unknown>, msg: string): void;
    error(obj: Record<string, unknown>, msg: string): void;
  };
}

export interface MailOutboxStats {
  processed: number;
  providerAccepted: number;
  retryPending: number;
  noRecipient: number;
  escalated: number;
  /** Vor dem Versand verworfen (SKIPPED), weil der Vorgang nicht mehr aktuell ist. */
  skipped: number;
  /** FAILED/UNKNOWN-Aufträge, deren für den Neuversand erhaltener Inhalt entfernt wurde. */
  resendContentCleared: number;
}

const candidateSelect = {
  id: true,
  tenantId: true,
  clientId: true,
  kind: true,
  purpose: true,
  resourceType: true,
  resourceId: true,
  staffHref: true,
  payload: true,
  secretVarsEnc: true,
  status: true,
  attemptCount: true,
  scanWaitMinutes: true,
} satisfies Prisma.MailOutboxSelect;

type Candidate = Omit<Prisma.MailOutboxGetPayload<{ select: typeof candidateSelect }>, 'kind'> & {
  kind: MailOutboxDispatch['kind'];
};
type Claimed = Candidate & { attemptNo: number; attemptAt: Date };
type Escalation = { title: string; body: string };

function purposeLabel(purpose: string): string {
  return MAIL_OUTBOX_PURPOSE_LABELS[purpose as MailOutboxPurpose] ?? 'Mandanten-E-Mail';
}

function retryDelayMs(attemptNo: number): number {
  return RETRY_BASE_DELAY_MS * 2 ** Math.max(0, attemptNo - 1);
}

/** A7: Abbruch vor jedem SMTP-Kontakt; die Kanzlei muss ihre SMTP-Einstellungen prüfen. */
const SMTP_CONFIG_UNAVAILABLE_REASON =
  'Die SMTP-Konfiguration war nicht lesbar oder ungültig; der Versand wurde vor jedem SMTP-Kontakt abgebrochen.';

/** Keine gesicherte Verbindung zum Mailserver; nichts wurde übergeben. */
const SMTP_UNREACHABLE_REASON =
  'Der Mailserver war nicht erreichbar (Namensauflösung, Verbindungsaufbau oder Zertifikat); die Nachricht wurde nicht übergeben.';

/** Die gebundene Fassung ist (noch) nicht auslieferbar; vom Laden des Anhangs geworfen. */
export class AnhangNichtFreigegeben extends Error {
  constructor(readonly pruefung: 'scan_pending' | 'scan_rejected') {
    super(`Anhang nicht freigegeben (${pruefung}).`);
    this.name = 'AnhangNichtFreigegeben';
  }
}

interface DefiniteFailure {
  reason: string;
  /** Eine Wiederholung ändert nichts: sofort FAILED mit diesem Text statt der Versuchszahl. */
  endgueltig?: string;
  /** Kein Fehlversuch, sondern Warten: nach dieser Zeit erneut prüfen. */
  wartenMinuten?: number;
  /** Zusatz für die Kanzlei-Benachrichtigung nach dem letzten Versuch. */
  staffHint?: string;
}

function definiteFailure(reason: string): DefiniteFailure {
  return { reason };
}

/** Fehlschlag, bevor ein SMTP-Dialog begann; null, wenn der Provider abgelehnt hat. */
function failureBeforeSmtpDialog(
  result: Pick<TemplateMailResult, 'smtpConfigUnavailable' | 'smtpUnreachable'>,
  contacts?: number,
): DefiniteFailure | null {
  const withContacts = (reason: string, outcome: string) =>
    contacts === undefined
      ? reason
      : `${reason} Keiner von ${contacts} Mail-Einzelversuchen wurde ${outcome}.`;
  if (result.smtpConfigUnavailable) {
    return {
      reason: withContacts(SMTP_CONFIG_UNAVAILABLE_REASON, 'an den Mail-Provider übergeben'),
      staffHint: 'Bitte die SMTP-Einstellungen prüfen.',
    };
  }
  if (result.smtpUnreachable) {
    return {
      reason: withContacts(SMTP_UNREACHABLE_REASON, 'vom Provider angenommen'),
      staffHint: 'Der Mailserver war nicht erreichbar.',
    };
  }
  return null;
}

/** Vor jedem SMTP-Kontakt gescheitert (Payload, Secret, Anhang): eindeutig nicht versendet. */
function failureWhilePreparing(error: unknown, row: Claimed): DefiniteFailure {
  if (!(error instanceof AnhangNichtFreigegeben))
    return definiteFailure(
      'Der Versandauftrag konnte nicht vorbereitet werden (Inhalt oder Anhang nicht lesbar).',
    );
  if (error.pruefung === 'scan_rejected')
    return {
      reason: 'Die Virenprüfung hat den Anhang nicht freigegeben.',
      endgueltig:
        'Die Virenprüfung hat den Anhang nicht freigegeben; die Mail ist nicht versendet.',
    };
  if (row.scanWaitMinutes < SCAN_WAIT_HOURS * 60)
    return {
      reason: 'Die Virenprüfung des Anhangs ist noch nicht abgeschlossen.',
      wartenMinuten: Math.min(Math.max(row.scanWaitMinutes, 1), SCAN_WAIT_MAX_DELAY_MINUTES),
    };
  const reason = `Die Virenprüfung des Anhangs war nach ${SCAN_WAIT_HOURS} Stunden nicht abgeschlossen`;
  return { reason: `${reason}.`, endgueltig: `${reason}; die Mail ist nicht versendet.` };
}

/** Terminalstatus: Inhalt und geheime Variablen verlassen den Auftrag. */
const CLEARED_CONTENT = {
  payload: {} as Prisma.InputJsonObject,
  secretVarsEnc: null,
  nextAttemptAt: null,
} as const;

/**
 * C4: FAILED und UNKNOWN behalten Inhalt und geheime Variablen für „Erneut
 * senden" (app.mail_outbox_resend setzt den Auftrag zurück nach QUEUED).
 */
const RETAINED_FOR_RESEND = { nextAttemptAt: null } as const;

function terminalContent(status: string, resourceType: string) {
  // TCMS Stufe 4: Mitteilungen des Tax-CMS (Bestätigungscode) behalten nie Inhalt
  // oder geheime Variablen, auch nicht für „Erneut senden“ (DB-CHECK
  // mail_outbox_tcms_content_check).
  if (MAIL_OUTBOX_NO_RESEND_RESOURCE_TYPES.has(resourceType)) return CLEARED_CONTENT;
  return status === 'FAILED' || status === 'UNKNOWN' ? RETAINED_FOR_RESEND : CLEARED_CONTENT;
}

/**
 * Entfernt den für „Erneut senden" erhaltenen Inhalt nach Ablauf des
 * Neuversandfensters und — unabhängig davon — sofort bei anonymisiertem
 * Mandanten. Status, Zähler und Zeitpunkte bleiben als Nachweis erhalten.
 */
async function clearExpiredResendContent(
  deps: MailOutboxDeliveryDeps,
  now: Date,
  scope: TenantScope,
): Promise<number> {
  const cutoff = new Date(now.getTime() - MAIL_OUTBOX_RESEND_WINDOW_DAYS * DAY_MS);
  const cleared = await deps.db.mailOutbox.updateMany({
    where: {
      ...scope,
      status: { in: ['FAILED', 'UNKNOWN'] },
      NOT: { payload: { equals: {} } },
      OR: [{ escalatedAt: { lte: cutoff } }, { client: { anonymizedAt: { not: null } } }],
    },
    data: { payload: {}, secretVarsEnc: null },
  });
  return cleared.count;
}

function staffNotification(
  row: Pick<Candidate, 'tenantId' | 'clientId' | 'resourceType' | 'resourceId' | 'staffHref'>,
  escalation: Escalation,
): NotifyInput {
  return {
    tenantId: row.tenantId,
    clientId: row.clientId,
    staffId: null,
    kind: 'SYSTEM_MAIL_FAILED',
    title: escalation.title,
    body: escalation.body,
    href: row.staffHref,
    ...mailOutboxHintResource(row),
  };
}

/**
 * Statuswechsel und Kanzlei-Hinweis in EINER Tenant-Transaktion. Gibt es den
 * Vorgang nicht mehr (etwa nach einer Anonymisierung), lehnt der
 * Notification-Trigger den Link als Fremdschlüsselverletzung ab, und beides
 * wird zurückgerollt; dann hängt der Hinweis im zweiten Anlauf am Mandanten.
 */
async function changeStatusAndNotify(
  deps: MailOutboxDeliveryDeps,
  row: Pick<Candidate, 'tenantId' | 'clientId' | 'resourceType' | 'resourceId' | 'staffHref'>,
  escalation: Escalation | undefined,
  change: (tx: Db) => Promise<boolean>,
): Promise<boolean> {
  const apply = (hint: NotifyInput | null) =>
    deps.runAtomic(row.tenantId, async (tx) => {
      if (!(await change(tx))) return false;
      if (hint) await deps.notifyStaff(tx, hint);
      return true;
    });
  const hint = escalation ? staffNotification(row, escalation) : null;
  try {
    return await apply(hint);
  } catch (error) {
    if (!hint || !isDatabaseError(error, 'FOREIGN_KEY_VIOLATION')) throw error;
    return apply({
      ...hint,
      resourceType: 'client',
      resourceId: row.clientId,
      href: `/staff/clients/${row.clientId}`,
    });
  }
}

type TenantScope = { tenantId?: string };

/** Im selben Lauf schon gescheiterte Aufträge stehen den übrigen nicht erneut im Weg. */
function withoutFailed(failedIds: ReadonlySet<string>): Prisma.MailOutboxWhereInput {
  return failedIds.size > 0 ? { id: { notIn: [...failedIds] } } : {};
}

async function escalateStrandedSending(
  deps: MailOutboxDeliveryDeps,
  run: TenantRun,
  now: Date,
  batchSize: number,
  scope: TenantScope,
  failedIds: Set<string>,
): Promise<number> {
  const cutoff = new Date(now.getTime() - MAIL_OUTBOX_IN_FLIGHT_TIMEOUT_MS);
  const stranded = await deps.db.mailOutbox.findMany({
    where: {
      ...scope,
      status: 'SENDING',
      lastAttemptAt: { lte: cutoff },
      ...withoutFailed(failedIds),
    },
    orderBy: [{ lastAttemptAt: 'asc' }, { id: 'asc' }],
    take: batchSize,
    select: {
      id: true,
      tenantId: true,
      clientId: true,
      purpose: true,
      resourceType: true,
      resourceId: true,
      staffHref: true,
      lastAttemptAt: true,
    },
  });

  let escalated = 0;
  for (const row of stranded) {
    const escalation = {
      title: 'Versandstatus einer Mandanten-E-Mail unklar',
      body: `${purposeLabel(row.purpose)}: Der Versandversuch wurde nicht eindeutig abgeschlossen. Wegen des Doppelversandrisikos sendet TaxTronik nicht automatisch erneut; bitte Empfang beim Mandanten prüfen.`,
    };
    const step = await run.step(
      { tenantId: row.tenantId, outboxId: row.id },
      () =>
        changeStatusAndNotify(deps, row, escalation, async (tx) => {
          const update = await tx.mailOutbox.updateMany({
            where: { id: row.id, status: 'SENDING', lastAttemptAt: row.lastAttemptAt },
            data: {
              ...terminalContent('UNKNOWN', row.resourceType),
              status: 'UNKNOWN',
              escalatedAt: now,
              lastError:
                'Ein gestarteter Versandversuch wurde nicht eindeutig abgeschlossen; kein automatischer Neuversand.',
            },
          });
          return update.count === 1;
        }),
      'hängender Versandversuch nicht eskaliert',
    );
    if (!step.ok) failedIds.add(row.id);
    else if (step.value) escalated += 1;
  }
  return escalated;
}

type ClaimOutcome =
  { kind: 'claimed'; row: Claimed } | { kind: 'skipped'; reason: string } | { kind: 'lost' };

/**
 * Prüft den Vorgang und beansprucht den Auftrag in EINER Tenant-Transaktion:
 * ist die Mail nicht mehr gewollt, endet er als SKIPPED (Inhalt entfernt);
 * sonst CAS nach SENDING vor jedem externen I/O. Beides ist an den gelesenen
 * Status und Versuchszähler gebunden.
 */
async function claimOrSkip(
  deps: MailOutboxDeliveryDeps,
  candidate: Candidate,
): Promise<ClaimOutcome> {
  const attemptNo = candidate.attemptCount + 1;
  const unchanged = {
    id: candidate.id,
    status: candidate.status,
    attemptCount: candidate.attemptCount,
  };
  return deps.runAtomic(candidate.tenantId, async (tx): Promise<ClaimOutcome> => {
    // Uhrzeit dieses Versuchs, nicht des Laufs: Vor den hinteren Aufträgen eines
    // Stapels können Minuten liegen, in denen ein Termin beginnt oder ein Code abläuft.
    const attemptAt = new Date();
    const relevance = await checkMailOutboxRelevanceTx(tx, candidate, attemptAt);
    if (!relevance.wanted) {
      const skipped = await tx.mailOutbox.updateMany({
        where: unchanged,
        data: {
          ...CLEARED_CONTENT,
          status: 'SKIPPED',
          lastError: mailOutboxSkipVermerk(relevance.reason),
        },
      });
      if (skipped.count !== 1) return { kind: 'lost' };
      await resolveMailOutboxHintTx(tx, candidate);
      return { kind: 'skipped', reason: relevance.reason };
    }
    const claimed = await tx.mailOutbox.updateMany({
      where: unchanged,
      data: {
        status: 'SENDING',
        attemptCount: { increment: 1 },
        lastAttemptAt: attemptAt,
        nextAttemptAt: null,
        lastError: 'Versandversuch gestartet; Providerstatus noch nicht bestimmt.',
      },
    });
    return claimed.count === 1
      ? { kind: 'claimed', row: { ...candidate, attemptNo, attemptAt } }
      : { kind: 'lost' };
  });
}

/** CAS auf genau den eigenen Claim; ein fremder oder eskalierter Zustand bleibt unberührt. */
function ownClaim(row: Claimed) {
  return {
    id: row.id,
    status: 'SENDING' as const,
    attemptCount: row.attemptNo,
    lastAttemptAt: row.attemptAt,
  };
}

async function persistTerminal(
  deps: MailOutboxDeliveryDeps,
  row: Claimed,
  input: {
    status: 'PROVIDER_ACCEPTED' | 'PARTIAL_FAILURE' | 'NO_RECIPIENT' | 'FAILED' | 'UNKNOWN';
    lastError: string | null;
    attempted?: number;
    accepted?: number;
    escalation?: Escalation;
  },
): Promise<boolean> {
  return changeStatusAndNotify(deps, row, input.escalation, async (tx) => {
    const update = await tx.mailOutbox.updateMany({
      where: ownClaim(row),
      data: {
        ...terminalContent(input.status, row.resourceType),
        status: input.status,
        acceptedAt: input.status === 'PROVIDER_ACCEPTED' ? row.attemptAt : null,
        lastError: input.lastError,
        escalatedAt: input.escalation ? row.attemptAt : null,
        ...(input.attempted !== undefined ? { recipientsAttempted: input.attempted } : {}),
        ...(input.accepted !== undefined ? { recipientsAccepted: input.accepted } : {}),
      },
    });
    if (update.count !== 1) return false;
    if (input.status === 'PROVIDER_ACCEPTED') await resolveMailOutboxHintTx(tx, row);
    return true;
  });
}

/** Der Anhang wird noch geprüft: später erneut, der Versuch zählt nicht. */
async function persistScanWait(
  deps: MailOutboxDeliveryDeps,
  row: Claimed,
  reason: string,
  wartenMinuten: number,
  stats: MailOutboxStats,
): Promise<void> {
  const update = await deps.runAtomic(row.tenantId, (tx) =>
    tx.mailOutbox.updateMany({
      where: ownClaim(row),
      data: {
        status: 'RETRY_PENDING',
        attemptCount: row.attemptNo - 1,
        nextAttemptAt: new Date(row.attemptAt.getTime() + wartenMinuten * 60_000),
        scanWaitMinutes: { increment: wartenMinuten },
        lastError: `${reason} Der Versand wartet darauf.`,
      },
    }),
  );
  if (update.count === 1) stats.retryPending += 1;
}

/** Eindeutig nicht versendet: Retry mit Backoff, nach dem letzten Versuch oder endgültig FAILED. */
async function persistDefiniteFailure(
  deps: MailOutboxDeliveryDeps,
  row: Claimed,
  failure: DefiniteFailure,
  attempted: number | undefined,
  stats: MailOutboxStats,
): Promise<void> {
  const { reason } = failure;
  if (failure.wartenMinuten !== undefined) {
    await persistScanWait(deps, row, reason, failure.wartenMinuten, stats);
    return;
  }
  if (failure.endgueltig || row.attemptNo >= MAIL_OUTBOX_MAX_ATTEMPTS) {
    const staffHint = failure.staffHint ? ` ${failure.staffHint}` : '';
    const ausgang =
      failure.endgueltig ??
      `Nach ${MAIL_OUTBOX_MAX_ATTEMPTS} eindeutig gescheiterten Versuchen wurde der automatische Versand beendet.${staffHint}`;
    const changed = await persistTerminal(deps, row, {
      status: 'FAILED',
      lastError: `${reason} Versuch ${row.attemptNo} von ${MAIL_OUTBOX_MAX_ATTEMPTS}; kein weiterer automatischer Versuch.`,
      attempted,
      accepted: attempted === undefined ? undefined : 0,
      escalation: {
        title: 'E-Mail an Mandanten fehlgeschlagen',
        body: `${purposeLabel(row.purpose)}: ${ausgang} Bitte Empfänger und Versandweg prüfen und den Mandanten gegebenenfalls direkt informieren.`,
      },
    });
    if (changed) stats.escalated += 1;
    return;
  }
  const update = await deps.runAtomic(row.tenantId, (tx) =>
    tx.mailOutbox.updateMany({
      where: ownClaim(row),
      data: {
        status: 'RETRY_PENDING',
        nextAttemptAt: new Date(row.attemptAt.getTime() + retryDelayMs(row.attemptNo)),
        lastError: `${reason} Versuch ${row.attemptNo} von ${MAIL_OUTBOX_MAX_ATTEMPTS}; erneuter Versuch geplant.`,
        ...(attempted !== undefined
          ? { recipientsAttempted: attempted, recipientsAccepted: 0 }
          : {}),
      },
    }),
  );
  if (update.count === 1) stats.retryPending += 1;
}

async function persistUncertain(
  deps: MailOutboxDeliveryDeps,
  row: Claimed,
  detail: { attempted?: number; accepted?: number },
  stats: MailOutboxStats,
): Promise<void> {
  const acceptedHint = detail.accepted
    ? `${detail.accepted} Mail-Einzelversuch(e) wurden sicher technisch angenommen; `
    : '';
  const changed = await persistTerminal(deps, row, {
    status: 'UNKNOWN',
    lastError: `${acceptedHint}mindestens ein Versuch endete ohne eindeutig bestimmbare Provider-Antwort. Kein automatischer Neuversand.`,
    attempted: detail.attempted,
    accepted: detail.accepted,
    escalation: {
      title: 'Versandstatus einer Mandanten-E-Mail unklar',
      body: `${purposeLabel(row.purpose)}: ${acceptedHint}der Versand endete ohne eindeutig bestimmbaren Providerstatus. Wegen des Doppelversandrisikos sendet TaxTronik nicht automatisch erneut; bitte Empfang beim Mandanten prüfen.`,
    },
  });
  if (changed) stats.escalated += 1;
}

async function persistDirectResult(
  deps: MailOutboxDeliveryDeps,
  row: Claimed,
  result: TemplateMailResult,
  hasFallback: boolean,
  stats: MailOutboxStats,
): Promise<void> {
  if (result.ok) {
    const changed = await persistTerminal(deps, row, {
      status: 'PROVIDER_ACCEPTED',
      lastError: null,
      attempted: 1,
      accepted: 1,
    });
    if (changed) stats.providerAccepted += 1;
    return;
  }
  if (result.uncertainFailure) {
    await persistUncertain(deps, row, { attempted: 1, accepted: 0 }, stats);
    return;
  }
  await persistDefiniteFailure(
    deps,
    row,
    failureBeforeSmtpDialog(result) ??
      definiteFailure(
        result.sentViaTemplate || hasFallback
          ? 'Der Mail-Provider hat die Nachricht ausdrücklich abgelehnt.'
          : 'Weder aktive Vorlage noch Ersatztext vorhanden.',
      ),
    1,
    stats,
  );
}

async function persistContactResult(
  deps: MailOutboxDeliveryDeps,
  row: Claimed,
  result: ContactNotificationResult,
  stats: MailOutboxStats,
): Promise<void> {
  if (result.attempted === 0) {
    const changed = await persistTerminal(deps, row, {
      status: 'NO_RECIPIENT',
      lastError:
        'Kein aktiver, per Portal-Login bestätigter Kontakt mit eingeschalteten Benachrichtigungen vorhanden.',
      attempted: 0,
      accepted: 0,
    });
    if (changed) stats.noRecipient += 1;
    return;
  }
  if (result.uncertainFailure) {
    await persistUncertain(
      deps,
      row,
      { attempted: result.attempted, accepted: result.recipients },
      stats,
    );
    return;
  }
  if (result.recipients === result.attempted) {
    const changed = await persistTerminal(deps, row, {
      status: 'PROVIDER_ACCEPTED',
      lastError: null,
      attempted: result.attempted,
      accepted: result.recipients,
    });
    if (changed) stats.providerAccepted += 1;
    return;
  }
  if (result.recipients > 0) {
    const changed = await persistTerminal(deps, row, {
      status: 'PARTIAL_FAILURE',
      lastError: `${result.recipients} von ${result.attempted} Mail-Einzelversuchen wurden vom Provider angenommen. Kein automatischer Neuversand wegen Doppelversandrisiko.`,
      attempted: result.attempted,
      accepted: result.recipients,
      escalation: {
        title: 'Mandanten-E-Mail nur teilweise zugestellt',
        body: `${purposeLabel(row.purpose)}: ${result.recipients} von ${result.attempted} Empfängern wurden technisch angenommen. Wegen des Doppelversandrisikos sendet TaxTronik nicht automatisch erneut; bitte die übrigen Kontakte prüfen.`,
      },
    });
    if (changed) stats.escalated += 1;
    return;
  }
  await persistDefiniteFailure(
    deps,
    row,
    failureBeforeSmtpDialog(result, result.attempted) ??
      definiteFailure(
        `Keiner von ${result.attempted} Mail-Einzelversuchen wurde vom Provider angenommen.`,
      ),
    result.attempted,
    stats,
  );
}

async function prepare(deps: MailOutboxDeliveryDeps, row: Claimed) {
  const payload = parseMailOutboxPayload(row.payload);
  const secretVars = openMailOutboxSecretVars(row);
  const attachments: MailAttachment[] = [];
  for (const ref of payload.attachments ?? []) {
    attachments.push(
      await deps.loadAttachment({ tenantId: row.tenantId, clientId: row.clientId, ref }),
    );
  }
  return mailOutboxDispatch(row, payload, secretVars, attachments);
}

async function deliver(
  deps: MailOutboxDeliveryDeps,
  row: Claimed,
  stats: MailOutboxStats,
): Promise<void> {
  let dispatch: Awaited<ReturnType<typeof prepare>>;
  try {
    dispatch = await prepare(deps, row);
  } catch (error) {
    deps.log.warn(
      { outboxId: row.id, tenantId: row.tenantId, errName: (error as Error).name },
      'mail-outbox: Versandauftrag konnte nicht vorbereitet werden',
    );
    await persistDefiniteFailure(deps, row, failureWhilePreparing(error, row), undefined, stats);
    return;
  }

  let outcome:
    | { kind: 'DIRECT'; result: TemplateMailResult }
    | { kind: 'CLIENT_CONTACTS'; result: ContactNotificationResult };
  try {
    outcome =
      dispatch.kind === 'DIRECT'
        ? { kind: 'DIRECT', result: await deps.sendTemplateMail(dispatch.options) }
        : { kind: 'CLIENT_CONTACTS', result: await deps.notifyClientContacts(dispatch.options) };
  } catch (error) {
    if (versandVorSmtpAbgebrochen(error)) {
      // Vorlage, Empfänger oder Einstellungen nicht lesbar: kein Mailserver
      // wurde angesprochen, also eindeutig nicht versendet.
      deps.log.warn(
        { outboxId: row.id, tenantId: row.tenantId, errName: (error as Error).name },
        'mail-outbox: Versand vor dem SMTP-Kontakt abgebrochen',
      );
      await persistDefiniteFailure(
        deps,
        row,
        definiteFailure(
          'Die Mail konnte nicht vorbereitet werden (Vorlage, Empfänger oder Einstellungen nicht lesbar); kein Mailserver wurde angesprochen.',
        ),
        undefined,
        stats,
      );
      return;
    }
    // Eine Exception kann nach tatsächlicher Provider-Annahme auftreten
    // (z. B. beim nachgelagerten n8n-Ereignis): niemals blind erneut senden.
    deps.log.error(
      { outboxId: row.id, tenantId: row.tenantId, errName: (error as Error).name },
      'mail-outbox: Versandstatus unklar',
    );
    await persistUncertain(deps, row, {}, stats);
    return;
  }

  // Scheitert erst das Speichern des Ergebnisses, bleibt der Claim SENDING und
  // wird nach MAIL_OUTBOX_IN_FLIGHT_TIMEOUT_MS als UNKNOWN eskaliert.
  if (outcome.kind === 'DIRECT') {
    const hasFallback = dispatch.kind === 'DIRECT' && Boolean(dispatch.options.fallback);
    await persistDirectResult(deps, row, outcome.result, hasFallback, stats);
  } else {
    await persistContactResult(deps, row, outcome.result, stats);
  }
}

/**
 * Ein Lauf: hängende Claims eskalieren, dann höchstens `batchSize` fällige
 * Aufträge zustellen oder als nicht mehr gewollt verwerfen (älteste zuerst).
 * Liefert die Zahl der bearbeiteten (`processed`), verworfenen (`skipped`) und
 * eskalierten (`escalated`) Aufträge, damit der Job bei vollem Batch weiterlaufen
 * kann. Ohne `tenantId` mandantenübergreifend (Regelbetrieb), sonst nur dieser
 * Tenant.
 *
 * Ein Fehler an einem Auftrag hält die übrigen nicht auf. Er landet in `run`,
 * das der Job am Ende als Fehler meldet; ohne `run` wirft der Lauf selbst.
 * `failedIds` sammelt diese Aufträge über die Batches eines Laufs: Sie bleiben
 * fällig (oder hängend) und stünden sonst in jedem weiteren Batch wieder vorn.
 */
export async function processMailOutbox(
  deps: MailOutboxDeliveryDeps,
  input: {
    now?: Date;
    batchSize?: number;
    tenantId?: string;
    run?: TenantRun;
    failedIds?: Set<string>;
  } = {},
): Promise<MailOutboxStats> {
  const now = input.now ?? new Date();
  const batchSize = input.batchSize ?? DEFAULT_BATCH_SIZE;
  const scope: TenantScope = input.tenantId ? { tenantId: input.tenantId } : {};
  const run = input.run ?? new TenantRun('mail-outbox-deliver');
  const failedIds = input.failedIds ?? new Set<string>();
  const stats: MailOutboxStats = {
    processed: 0,
    providerAccepted: 0,
    retryPending: 0,
    noRecipient: 0,
    escalated: await escalateStrandedSending(deps, run, now, batchSize, scope, failedIds),
    skipped: 0,
    resendContentCleared: 0,
  };
  const cleared = await run.step(
    { tenantId: input.tenantId ?? null },
    () => clearExpiredResendContent(deps, now, scope),
    'erhaltene Inhalte nicht entfernt',
  );
  if (cleared.ok) stats.resendContentCleared = cleared.value;

  const candidates = (await deps.db.mailOutbox.findMany({
    where: {
      ...scope,
      kind: { not: 'CLIENT_STAFF' },
      status: { in: ['QUEUED', 'RETRY_PENDING'] },
      nextAttemptAt: { lte: now },
      ...withoutFailed(failedIds),
    },
    orderBy: [{ nextAttemptAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    take: batchSize,
    select: candidateSelect,
  })) as Candidate[];

  for (const candidate of candidates) {
    // Vor dem Claim bleibt der Auftrag fällig, danach SENDING bis zur Eskalation:
    // In beiden Fällen sendet kein Lauf dieselbe Mail ein zweites Mal.
    const step = await run.step(
      { tenantId: candidate.tenantId, outboxId: candidate.id },
      () => deliverCandidate(deps, candidate, stats),
      'Versandauftrag nicht abgeschlossen',
    );
    if (!step.ok) failedIds.add(candidate.id);
  }
  if (!input.run) run.throwIfFailed();
  return stats;
}

async function deliverCandidate(
  deps: MailOutboxDeliveryDeps,
  candidate: Candidate,
  stats: MailOutboxStats,
): Promise<void> {
  const outcome = await claimOrSkip(deps, candidate);
  if (outcome.kind === 'skipped') {
    stats.skipped += 1;
    deps.log.info(
      {
        outboxId: candidate.id,
        tenantId: candidate.tenantId,
        purpose: candidate.purpose,
        reason: outcome.reason,
      },
      'mail-outbox: Versandauftrag verworfen, Vorgang nicht mehr aktuell',
    );
    return;
  }
  if (outcome.kind === 'lost') return;
  stats.processed += 1;
  await deliver(deps, outcome.row, stats);
}
