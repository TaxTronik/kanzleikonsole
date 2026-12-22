// =============================================================================
// Persistierter Benachrichtigungsfluss fuer automatische Steuertermin-
// Anforderungen. Fachkatalog: TAX-DEADLINE-AUTOREQUEST-001.
//
// Die Portal-Anforderung existiert zu diesem Zeitpunkt bereits. Dieser
// Baustein erzeugt deshalb niemals einen Request, sondern arbeitet immer mit
// derselben requestId. Provider-Annahme, tatsaechliche Zustellung und
// Kenntnisnahme sind bewusst verschiedene Aussagen; wir persistieren hier nur
// die erste davon.
// =============================================================================

import type {
  Prisma,
  RequestPriority,
  RequestStatus,
  TaxDeadlineNotificationStatus,
} from '@prisma/client';
import { MANDANT_PORTAL_OFFEN } from '@taxtronik/db/portal-zugang';
import type { AutomaticTaxRequestOpenedInput } from '@taxtronik/mail';
import { versandVorSmtpAbgebrochen } from '@taxtronik/mail/mail-fehler';

const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 4 * 60_000;
const IN_FLIGHT_TIMEOUT_MS = 30 * 60_000;
const WORKER_ELIGIBLE_STATUSES = new Set<TaxDeadlineNotificationStatus>(['QUEUED', 'FAILED']);
const ACTIVE_REQUEST_STATUSES = ['OPEN', 'IN_PROGRESS'] as const satisfies readonly RequestStatus[];
const ACTIVE_REQUEST_STATUS_SET = new Set<RequestStatus>(ACTIVE_REQUEST_STATUSES);

type Db = Prisma.TransactionClient;

interface StaffNotificationInput {
  tenantId: string;
  staffId: null;
  kind: 'TAX_DEADLINE_NOTIFICATION_FAILED';
  title: string;
  body: string;
  href: string;
  resourceType: 'tax_deadline';
  resourceId: string;
}

export interface TaxDeadlineNotificationDeps {
  db: Db;
  runAtomic: <T>(fn: (tx: Db) => Promise<T>) => Promise<T>;
  notifyAutomaticTaxRequestOpened: (input: AutomaticTaxRequestOpenedInput) => Promise<{
    ok: boolean;
    recipients: number;
    attempted: number;
    externalSideEffectOccurred: boolean;
    uncertainFailure: boolean;
    /** A7: Abbruch vor jedem SMTP-Kontakt wegen nicht lesbarer SMTP-Konfiguration. */
    smtpConfigUnavailable?: true;
    /** Keine Verbindung zum Mailserver (Namensauflösung, Verbindungsaufbau, Zertifikat). */
    smtpUnreachable?: true;
  }>;
  upsertStaffNotification: (tx: Db, input: StaffNotificationInput) => Promise<unknown>;
  resolveFailureNotifications: (
    tx: Db,
    input: { tenantId: string; deadlineId: string },
  ) => Promise<unknown>;
  /** Ein gescheiterter Termin wird gemeldet; die übrigen laufen weiter. */
  reportFailure: (input: { tenantId: string; deadlineId: string; error: unknown }) => void;
  /** Ausnahme des Versands; `beforeSmtp`: vor jedem SMTP-Kontakt, also nicht versendet. */
  logDispatchError?: (input: {
    tenantId: string;
    deadlineId: string;
    requestId: string;
    beforeSmtp: boolean;
    error: unknown;
  }) => void;
}

export interface TaxDeadlineNotificationStats {
  processed: number;
  providerAccepted: number;
  recipientsAccepted: number;
  retryPending: number;
  escalated: number;
}

const candidateSelect = {
  id: true,
  tenantId: true,
  clientId: true,
  requestId: true,
  dueDate: true,
  autoRequestNotificationStatus: true,
  autoRequestNotificationAttemptCount: true,
  autoRequestNotificationNextAttemptAt: true,
  request: {
    select: {
      id: true,
      priority: true,
      status: true,
      dueAt: true,
    },
  },
} satisfies Prisma.TaxDeadlineSelect;

type Candidate = Prisma.TaxDeadlineGetPayload<{ select: typeof candidateSelect }>;
type ReadyCandidate = Candidate & {
  requestId: string;
  request: NonNullable<Candidate['request']>;
};
type NotificationDispatchResult = Awaited<
  ReturnType<TaxDeadlineNotificationDeps['notifyAutomaticTaxRequestOpened']>
>;

function failureNotification(
  candidate: Pick<Candidate, 'id' | 'tenantId' | 'requestId'>,
  title: string,
  body: string,
): StaffNotificationInput {
  return {
    tenantId: candidate.tenantId,
    staffId: null,
    kind: 'TAX_DEADLINE_NOTIFICATION_FAILED',
    title,
    body,
    href: candidate.requestId ? `/staff/requests/${candidate.requestId}` : '/staff/tax-deadlines',
    resourceType: 'tax_deadline',
    resourceId: candidate.id,
  };
}

async function escalateStrandedUnknown(
  deps: TaxDeadlineNotificationDeps,
  tenantId: string,
  now: Date,
): Promise<number> {
  const stranded = await deps.db.taxDeadline.findMany({
    where: {
      tenantId,
      autoRequestNotificationStatus: 'UNKNOWN',
      autoRequestNotificationEscalatedAt: null,
      autoRequestNotificationLastAttemptAt: {
        lte: new Date(now.getTime() - IN_FLIGHT_TIMEOUT_MS),
      },
    },
    select: { id: true, tenantId: true, requestId: true },
  });

  let escalated = 0;
  const escalate = (candidate: (typeof stranded)[number]) =>
    deps.runAtomic(async (tx) => {
      const changed = await tx.taxDeadline.updateMany({
        where: {
          id: candidate.id,
          tenantId,
          autoRequestNotificationStatus: 'UNKNOWN',
          autoRequestNotificationEscalatedAt: null,
          autoRequestNotificationLastAttemptAt: {
            lte: new Date(now.getTime() - IN_FLIGHT_TIMEOUT_MS),
          },
        },
        data: {
          autoRequestNotificationEscalatedAt: now,
          autoRequestNotificationNextAttemptAt: null,
          autoRequestNotificationLastError:
            'Ein gestarteter Versandversuch wurde nicht eindeutig abgeschlossen; kein automatischer Neuversand.',
        },
      });
      if (changed.count === 0) return false;
      await deps.upsertStaffNotification(
        tx,
        failureNotification(
          candidate,
          'Versandstatus einer Auto-Anforderung ist unklar',
          'Der technische Versandversuch wurde nicht eindeutig abgeschlossen. Bitte Empfänger und Versand manuell prüfen; TaxTronik sendet nicht automatisch erneut.',
        ),
      );
      return true;
    });
  for (const candidate of stranded) {
    try {
      if (await escalate(candidate)) escalated += 1;
    } catch (error) {
      deps.reportFailure({ tenantId, deadlineId: candidate.id, error });
    }
  }
  return escalated;
}

async function claimAttempt(
  deps: TaxDeadlineNotificationDeps,
  candidate: Candidate,
  attemptAt: Date,
): Promise<number | null> {
  const attemptNo = candidate.autoRequestNotificationAttemptCount + 1;
  const claimed = await deps.runAtomic((tx) =>
    tx.taxDeadline.updateMany({
      where: {
        id: candidate.id,
        tenantId: candidate.tenantId,
        requestId: candidate.requestId,
        autoRequestNotificationStatus: candidate.autoRequestNotificationStatus,
        autoRequestNotificationAttemptCount: candidate.autoRequestNotificationAttemptCount,
        autoRequestNotificationNextAttemptAt: candidate.autoRequestNotificationNextAttemptAt,
        // TAX-DEADLINE-AUTOREQUEST-001: Der Request-Status wird im selben
        // atomaren UPDATE wie der In-Flight-Claim geprueft. Ein zwischen dem
        // Kandidaten-Read und dem Claim geschlossener/stornierter Request darf
        // damit kein externes I/O mehr ausloesen. Dasselbe gilt nach dem
        // Mandatsende (CLIENT-MANDATE-LIFECYCLE-001) und ohne Freischaltung.
        request: { status: { in: [...ACTIVE_REQUEST_STATUSES] } },
        client: MANDANT_PORTAL_OFFEN,
      },
      data: {
        // UNKNOWN ist gleichzeitig ein fail-closed In-Flight-Claim: stirbt der
        // Prozess nach einer moeglichen Provider-Annahme, darf der naechste
        // Lauf nicht blind noch einmal senden.
        autoRequestNotificationStatus: 'UNKNOWN',
        autoRequestNotificationAttemptCount: { increment: 1 },
        autoRequestNotificationLastAttemptAt: attemptAt,
        autoRequestNotificationNextAttemptAt: null,
        autoRequestNotificationAcceptedAt: null,
        autoRequestNotificationLastError:
          'Versandversuch gestartet; Providerstatus noch nicht bestimmt.',
      },
    }),
  );
  return claimed.count === 1 ? attemptNo : null;
}

async function orphanNotificationForTerminalRequest(
  deps: TaxDeadlineNotificationDeps,
  candidate: Candidate,
): Promise<boolean> {
  return deps.runAtomic(async (tx) => {
    const changed = await tx.taxDeadline.updateMany({
      where: {
        id: candidate.id,
        tenantId: candidate.tenantId,
        requestId: candidate.requestId,
        autoRequestNotificationStatus: candidate.autoRequestNotificationStatus,
        autoRequestNotificationAttemptCount: candidate.autoRequestNotificationAttemptCount,
        autoRequestNotificationNextAttemptAt: candidate.autoRequestNotificationNextAttemptAt,
        // Auch die Terminalitaet ist Teil des CAS: Wird der Request parallel
        // wieder geoeffnet, bleibt die Versandvormerkung bestehen und wird
        // erst im naechsten Lauf anhand des neuen Status bewertet.
        request: { status: { notIn: [...ACTIVE_REQUEST_STATUSES] } },
      },
      // `requestId` ist der technische Benachrichtigungs-Pointer. Der
      // Datenbank-Guard ueberfuehrt den Zustand dabei nach ORPHANED, entfernt
      // den Scheduler-Zeitpunkt und bewahrt Versuchs-/Fehlerhistorie. Der
      // eigentliche Request samt stabiler Herkunft `taxDeadlineId` bleibt
      // unveraendert erhalten.
      data: { requestId: null },
    });
    if (changed.count !== 1) return false;
    await deps.resolveFailureNotifications(tx, {
      tenantId: candidate.tenantId,
      deadlineId: candidate.id,
    });
    return true;
  });
}

async function persistTerminalOutcome(
  deps: TaxDeadlineNotificationDeps,
  candidate: Candidate,
  attemptNo: number,
  attemptAt: Date,
  input: {
    status: TaxDeadlineNotificationStatus;
    error: string | null;
    acceptedAt?: Date | null;
    escalate?: { title: string; body: string };
  },
): Promise<boolean> {
  return deps.runAtomic(async (tx) => {
    const changed = await tx.taxDeadline.updateMany({
      where: {
        id: candidate.id,
        tenantId: candidate.tenantId,
        requestId: candidate.requestId,
        autoRequestNotificationStatus: 'UNKNOWN',
        autoRequestNotificationAttemptCount: attemptNo,
        autoRequestNotificationLastAttemptAt: attemptAt,
      },
      data: {
        autoRequestNotificationStatus: input.status,
        autoRequestNotificationAcceptedAt: input.acceptedAt ?? null,
        autoRequestNotificationNextAttemptAt: null,
        autoRequestNotificationLastError: input.error,
        autoRequestNotificationEscalatedAt: input.escalate ? attemptAt : null,
      },
    });
    if (changed.count !== 1) return false;
    if (input.escalate) {
      await deps.upsertStaffNotification(
        tx,
        failureNotification(candidate, input.escalate.title, input.escalate.body),
      );
    } else if (input.status === 'PROVIDER_ACCEPTED') {
      await deps.resolveFailureNotifications(tx, {
        tenantId: candidate.tenantId,
        deadlineId: candidate.id,
      });
    }
    return true;
  });
}

/** Eindeutig gescheiterter Versuch: Text am Termin und Zusatz im Kanzlei-Hinweis. */
type DefiniteFailure = { error: (attemptNo: number) => string; staffHint: string };

function definiteFailure(
  result: Pick<
    NotificationDispatchResult,
    'attempted' | 'smtpConfigUnavailable' | 'smtpUnreachable'
  >,
): DefiniteFailure {
  // A7: Die SMTP-Konfiguration der Kanzlei war nicht lesbar oder ungültig; der
  // Versuch endete vor jedem SMTP-Kontakt und ist damit eindeutig gescheitert.
  if (result.smtpConfigUnavailable) {
    return {
      error: (attemptNo) =>
        `Die SMTP-Konfiguration war in Versuch ${attemptNo} nicht lesbar oder ungültig; keiner von ${result.attempted} Versandversuchen wurde an den Mail-Provider übergeben`,
      staffHint:
        ' Die SMTP-Konfiguration war nicht lesbar oder ungültig; bitte die SMTP-Einstellungen prüfen.',
    };
  }
  if (result.smtpUnreachable) {
    return {
      error: (attemptNo) =>
        `Der Mailserver war in Versuch ${attemptNo} nicht erreichbar (Namensauflösung, Verbindungsaufbau oder Zertifikat); keiner von ${result.attempted} Versandversuchen wurde vom Provider angenommen`,
      staffHint: ' Der Mailserver war nicht erreichbar.',
    };
  }
  return {
    error: (attemptNo) =>
      `Keiner von ${result.attempted} Versandversuchen wurde in Versuch ${attemptNo} vom Provider angenommen`,
    staffHint: '',
  };
}

/** Ausnahme vor dem SMTP-Kontakt: Empfänger, Vorlage oder Einstellungen nicht lesbar. */
const PREPARATION_FAILURE: DefiniteFailure = {
  error: (attemptNo) =>
    `Die Mail konnte in Versuch ${attemptNo} nicht vorbereitet werden (Vorlage, Empfänger oder Einstellungen nicht lesbar); kein Mailserver wurde angesprochen`,
  staffHint: '',
};

async function persistDefiniteFailure(
  deps: TaxDeadlineNotificationDeps,
  candidate: Candidate,
  attemptNo: number,
  attemptAt: Date,
  failure: DefiniteFailure,
  stats: TaxDeadlineNotificationStats,
): Promise<void> {
  const exhausted = attemptNo >= MAX_ATTEMPTS;
  const outcome = await deps.runAtomic(async (tx) => {
    const changed = await tx.taxDeadline.updateMany({
      where: {
        id: candidate.id,
        tenantId: candidate.tenantId,
        requestId: candidate.requestId,
        autoRequestNotificationStatus: 'UNKNOWN',
        autoRequestNotificationAttemptCount: attemptNo,
        autoRequestNotificationLastAttemptAt: attemptAt,
      },
      data: {
        autoRequestNotificationStatus: exhausted ? 'ESCALATED' : 'FAILED',
        autoRequestNotificationAcceptedAt: null,
        autoRequestNotificationNextAttemptAt: exhausted
          ? null
          : new Date(attemptAt.getTime() + RETRY_DELAY_MS),
        autoRequestNotificationLastError:
          failure.error(attemptNo) + (exhausted ? '; maximale Versuchszahl erreicht.' : '.'),
        autoRequestNotificationEscalatedAt: exhausted ? attemptAt : null,
      },
    });
    if (changed.count !== 1) return 'lost-claim';
    if (!exhausted) return 'retry';
    await deps.upsertStaffNotification(
      tx,
      failureNotification(
        candidate,
        'Benachrichtigung einer Auto-Anforderung fehlgeschlagen',
        `Nach ${MAX_ATTEMPTS} eindeutigen technischen Fehlversuchen wurde der automatische Versand beendet.${failure.staffHint} Die Portal-Anforderung bleibt bestehen; bitte Versandweg und Empfänger manuell prüfen.`,
      ),
    );
    return 'escalated';
  });
  if (outcome === 'retry') stats.retryPending += 1;
  if (outcome === 'escalated') stats.escalated += 1;
}

function hasConsistentRequest(candidate: Candidate): candidate is ReadyCandidate {
  return Boolean(
    candidate.requestId && candidate.request && candidate.request.id === candidate.requestId,
  );
}

async function escalateInconsistentRequest(
  deps: TaxDeadlineNotificationDeps,
  candidate: Candidate,
  now: Date,
): Promise<boolean> {
  return deps.runAtomic(async (tx) => {
    const update = await tx.taxDeadline.updateMany({
      where: {
        id: candidate.id,
        tenantId: candidate.tenantId,
        requestId: candidate.requestId,
        autoRequestNotificationStatus: candidate.autoRequestNotificationStatus,
        autoRequestNotificationAttemptCount: candidate.autoRequestNotificationAttemptCount,
      },
      data: {
        autoRequestNotificationStatus: 'UNKNOWN',
        autoRequestNotificationNextAttemptAt: null,
        autoRequestNotificationLastError:
          'Die gespeicherte Request-Verknuepfung konnte nicht eindeutig aufgeloest werden.',
        autoRequestNotificationEscalatedAt: now,
      },
    });
    if (update.count !== 1) return false;
    await deps.upsertStaffNotification(
      tx,
      failureNotification(
        candidate,
        'Auto-Anforderung kann nicht benachrichtigt werden',
        'Die gespeicherte Request-Verknuepfung ist inkonsistent. Es wurde keine zweite Anforderung erzeugt und kein Versand versucht.',
      ),
    );
    return true;
  });
}

async function persistNoRecipientResult(
  deps: TaxDeadlineNotificationDeps,
  candidate: ReadyCandidate,
  attemptNo: number,
  attemptAt: Date,
  result: NotificationDispatchResult,
  stats: TaxDeadlineNotificationStats,
): Promise<void> {
  const sideEffectHint = result.externalSideEffectOccurred
    ? ' Das einmalige n8n-Ereignis wurde dennoch ausgelöst.'
    : '';
  const changed = await persistTerminalOutcome(deps, candidate, attemptNo, attemptAt, {
    status: 'NO_RECIPIENT',
    error: `Kein aktiver, per Portal-Login bestätigter Kontakt mit eingeschalteten Benachrichtigungen vorhanden.${sideEffectHint}`,
    escalate: {
      title: 'Auto-Anforderung ohne Benachrichtigungsempfänger',
      body: `Die Portal-Anforderung wurde angelegt, aber es ist kein aktiver, per Portal-Login bestätigter Kontakt mit eingeschalteten Benachrichtigungen vorhanden.${sideEffectHint} Bitte Empfängerzuordnung manuell prüfen.`,
    },
  });
  if (changed) stats.escalated += 1;
}

async function persistUncertainResult(
  deps: TaxDeadlineNotificationDeps,
  candidate: ReadyCandidate,
  attemptNo: number,
  attemptAt: Date,
  result: NotificationDispatchResult,
  stats: TaxDeadlineNotificationStats,
): Promise<void> {
  const acceptedHint =
    result.recipients > 0
      ? `${result.recipients} Mail-Einzelversuch(e) wurden sicher technisch angenommen; `
      : '';
  const sideEffectHint = result.externalSideEffectOccurred
    ? ' Ein externer Workflow wurde bereits ausgelöst.'
    : '';
  const changed = await persistTerminalOutcome(deps, candidate, attemptNo, attemptAt, {
    status: 'UNKNOWN',
    error: `${acceptedHint}mindestens ein SMTP-Versuch endete ohne explizite Provider-Ablehnung; der Gesamtausgang ist nicht sicher bestimmbar.${sideEffectHint} Kein automatischer Neuversand.`,
    escalate: {
      title: 'Versandstatus einer Auto-Anforderung ist unklar',
      body: `${acceptedHint}mindestens ein SMTP-Versuch endete ohne eindeutig bestimmbare Provider-Antwort.${sideEffectHint} Wegen des Doppelversandrisikos erfolgt kein automatischer Neuversand; bitte manuell prüfen.`,
    },
  });
  if (changed) {
    stats.recipientsAccepted += result.recipients;
    stats.escalated += 1;
  }
}

async function persistAcceptedResult(
  deps: TaxDeadlineNotificationDeps,
  candidate: ReadyCandidate,
  attemptNo: number,
  attemptAt: Date,
  result: NotificationDispatchResult,
  stats: TaxDeadlineNotificationStats,
): Promise<void> {
  const changed = await persistTerminalOutcome(deps, candidate, attemptNo, attemptAt, {
    status: 'PROVIDER_ACCEPTED',
    error: null,
    acceptedAt: attemptAt,
  });
  if (changed) {
    stats.providerAccepted += 1;
    stats.recipientsAccepted += result.recipients;
  }
}

async function persistPartialResult(
  deps: TaxDeadlineNotificationDeps,
  candidate: ReadyCandidate,
  attemptNo: number,
  attemptAt: Date,
  result: NotificationDispatchResult,
  stats: TaxDeadlineNotificationStats,
): Promise<void> {
  const sideEffectHint = result.externalSideEffectOccurred
    ? ' Ein externer Workflow wurde bereits ausgelöst.'
    : '';
  const changed = await persistTerminalOutcome(deps, candidate, attemptNo, attemptAt, {
    status: 'PARTIAL_FAILURE',
    error: `${result.recipients} von ${result.attempted} Mail-Einzelversuchen wurden vom Provider angenommen.${sideEffectHint} Kein automatischer Neuversand wegen Doppelverarbeitungsrisiko.`,
    escalate: {
      title: 'Auto-Anforderung nur teilweise benachrichtigt',
      body: `${result.recipients} von ${result.attempted} Mail-Empfängerversuchen wurden technisch angenommen.${sideEffectHint} Wegen des Doppelverarbeitungsrisikos erfolgt kein automatischer Neuversand; bitte manuell prüfen.`,
    },
  });
  if (changed) {
    stats.recipientsAccepted += result.recipients;
    stats.escalated += 1;
  }
}

async function persistNotificationResult(
  deps: TaxDeadlineNotificationDeps,
  candidate: ReadyCandidate,
  attemptNo: number,
  attemptAt: Date,
  result: NotificationDispatchResult,
  stats: TaxDeadlineNotificationStats,
): Promise<void> {
  if (result.attempted === 0) {
    await persistNoRecipientResult(deps, candidate, attemptNo, attemptAt, result, stats);
    return;
  }
  if (result.uncertainFailure) {
    await persistUncertainResult(deps, candidate, attemptNo, attemptAt, result, stats);
    return;
  }
  if (result.recipients === result.attempted) {
    await persistAcceptedResult(deps, candidate, attemptNo, attemptAt, result, stats);
    return;
  }
  if (result.recipients > 0 || result.externalSideEffectOccurred) {
    await persistPartialResult(deps, candidate, attemptNo, attemptAt, result, stats);
    return;
  }

  // Eindeutig: ausdrückliche Provider-Ablehnung aller Einzelversuche, (A7)
  // Abbruch vor jedem SMTP-Kontakt wegen nicht lesbarer SMTP-Konfiguration oder
  // keine Verbindung zum Mailserver.
  await persistDefiniteFailure(
    deps,
    candidate,
    attemptNo,
    attemptAt,
    definiteFailure(result),
    stats,
  );
}

async function persistUncertainException(
  deps: TaxDeadlineNotificationDeps,
  candidate: ReadyCandidate,
  attemptNo: number,
  attemptAt: Date,
  stats: TaxDeadlineNotificationStats,
): Promise<void> {
  // Eine Exception kann nach tatsaechlicher Provider-Annahme auftreten
  // (z. B. nachgelagerter n8n-Side-Effect). Deshalb niemals blind erneut.
  const changed = await persistTerminalOutcome(deps, candidate, attemptNo, attemptAt, {
    status: 'UNKNOWN',
    error:
      'Der Versandversuch endete mit einem unklaren technischen Zustand; Provider-Annahme nicht sicher bestimmbar.',
    escalate: {
      title: 'Versandstatus einer Auto-Anforderung ist unklar',
      body: 'Der technische Versandversuch endete ohne eindeutig bestimmbaren Providerstatus. Wegen des Doppelversandrisikos erfolgt kein automatischer Neuversand; bitte manuell prüfen.',
    },
  });
  if (changed) stats.escalated += 1;
}

async function processNotificationCandidate(
  deps: TaxDeadlineNotificationDeps,
  candidate: Candidate,
  now: Date,
  stats: TaxDeadlineNotificationStats,
): Promise<void> {
  // Defense in depth: Selbst bei einem fehlerhaften DB-Adapter oder einer
  // spaeter erweiterten Query bleiben ORPHANED und alle terminalen Zustaende
  // vom Versand ausgeschlossen.
  if (!WORKER_ELIGIBLE_STATUSES.has(candidate.autoRequestNotificationStatus)) return;

  // Eine inkonsistente Verknuepfung ist kein Anlass, einen neuen Request zu
  // erzeugen. Sie wird wie ein unklarer technischer Zustand eskaliert.
  if (!hasConsistentRequest(candidate)) {
    const changed = await escalateInconsistentRequest(deps, candidate, now);
    if (changed) stats.escalated += 1;
    return;
  }

  // RESPONDED ist ebenso nicht mehr mandantenseitig offen. Fuer den
  // Versand sind ausschliesslich OPEN und IN_PROGRESS zugelassen; CLOSED,
  // CANCELLED und RESPONDED werden ohne externen Versuch terminalisiert.
  if (!ACTIVE_REQUEST_STATUS_SET.has(candidate.request.status)) {
    await orphanNotificationForTerminalRequest(deps, candidate);
    return;
  }

  const attemptAt = new Date();
  const attemptNo = await claimAttempt(deps, candidate, attemptAt);
  if (attemptNo === null) return;
  stats.processed += 1;

  try {
    const result = await deps.notifyAutomaticTaxRequestOpened({
      tenantId: candidate.tenantId,
      clientId: candidate.clientId,
      requestId: candidate.requestId,
      priority: candidate.request.priority as RequestPriority,
      dueAtIso: (candidate.request.dueAt ?? candidate.dueDate).toISOString(),
    });
    await persistNotificationResult(deps, candidate, attemptNo, attemptAt, result, stats);
  } catch (error) {
    // Vor dem SMTP-Kontakt: weder Mail noch n8n-Ereignis, also wiederholbar.
    const beforeSmtp = versandVorSmtpAbgebrochen(error);
    deps.logDispatchError?.({
      tenantId: candidate.tenantId,
      deadlineId: candidate.id,
      requestId: candidate.requestId,
      beforeSmtp,
      error,
    });
    await (beforeSmtp
      ? persistDefiniteFailure(deps, candidate, attemptNo, attemptAt, PREPARATION_FAILURE, stats)
      : persistUncertainException(deps, candidate, attemptNo, attemptAt, stats));
  }
}

export async function processTaxDeadlineNotifications(
  deps: TaxDeadlineNotificationDeps,
  input: { tenantId: string; now?: Date },
): Promise<TaxDeadlineNotificationStats> {
  const now = input.now ?? new Date();
  const stats: TaxDeadlineNotificationStats = {
    processed: 0,
    providerAccepted: 0,
    recipientsAccepted: 0,
    retryPending: 0,
    escalated: await escalateStrandedUnknown(deps, input.tenantId, now),
  };

  const candidates = await deps.db.taxDeadline.findMany({
    where: {
      tenantId: input.tenantId,
      requestId: { not: null },
      autoRequestNotificationAttemptCount: { lt: MAX_ATTEMPTS },
      OR: [
        {
          autoRequestNotificationStatus: 'QUEUED',
          autoRequestNotificationNextAttemptAt: { lte: now },
        },
        {
          autoRequestNotificationStatus: 'FAILED',
          autoRequestNotificationNextAttemptAt: { lte: now },
        },
      ],
      // CLIENT-MANDATE-LIFECYCLE-001: Nach dem Mandatsende geht nichts mehr
      // hinaus, auch kein n8n-Ereignis. Die Vormerkung bleibt und wird
      // nachgeholt, falls das Mandat fortgeführt wird. Bereits abgeschlossene
      // Anforderungen werden weiterhin aus der technischen Pipeline geloest.
      AND: {
        OR: [
          { client: MANDANT_PORTAL_OFFEN },
          { request: { status: { notIn: [...ACTIVE_REQUEST_STATUSES] } } },
        ],
      },
    },
    orderBy: [{ autoRequestNotificationNextAttemptAt: 'asc' }, { createdAt: 'asc' }],
    select: candidateSelect,
  });

  // Ein Versandversuch ist vor dem ersten externen Kontakt als UNKNOWN
  // beansprucht. Scheitert danach das Speichern, sendet auch eine Wiederholung
  // nicht erneut, sondern eskaliert den liegengebliebenen Versuch.
  for (const candidate of candidates) {
    try {
      await processNotificationCandidate(deps, candidate, now, stats);
    } catch (error) {
      deps.reportFailure({ tenantId: input.tenantId, deadlineId: candidate.id, error });
    }
  }

  return stats;
}
