import { createWorker } from '../worker-factory';
import type { Worker } from 'bullmq';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import {
  deleteObjectVersion,
  NULL_VERSION_ID,
  recoverPreparedBytesCommit,
} from '@taxtronik/storage';
import { connection } from '../queues';
import { prismaOwner } from '../prisma-owner';
import { log } from '../logger';
import { isWorkerClosing, startRunBudget, type RunBudget } from '../run-budget';
import { errorMessage, isFinalAttempt, TenantRun } from '../tenant-run';
import {
  recordMaintenanceBacklog,
  type MaintenanceBacklogStatus,
  type TenantBacklog,
} from '../maintenance-backlog';

// S-01: Systemweite Speicherbereinigung über das gemeinsame Orphan-Journal aller
// Tenants (Claims, Abgleich mit Dokumentfassungen) bleibt beim Owner-Client.
const CLAIM_STALE_MS = 30 * 60_000;
// Ein verlorenes COMMIT-ACK ist zunaechst mehrdeutig. Der Abstand stellt
// sicher, dass die urspruengliche DB-Transaktion beendet ist, bevor wir ihren
// dauerhaft sichtbaren Zustand auf einer frischen Owner-Verbindung bewerten.
export const RECONCILIATION_GRACE_MS = 30 * 60_000;
const BATCH_SIZE = 100;
/**
 * In der GwG-Selbstauskunft vor der Einreichung zurückgezogene Dateien (app.gwg_guest_discard).
 * Sie gehören nicht zu den Nachweisen; ihre technische Sperre (GOVERNANCE) hebt der Lauf auf.
 */
const OHNE_NACHWEISFRIST = 'portal.gwg.discard';
/** Der Objektspeicher fasst doppelte Schrägstriche zusammen: Andere Schreibweise, selbe Datei. */
const NICHT_KANONISCH = /\/\/|\/\.{1,2}(\/|$)/;

/** Fehlertext für das Orphan-Journal, auf die gespeicherte Länge begrenzt. */
function journalError(error: unknown): string {
  return errorMessage(error).slice(0, 2000);
}

/** Fällige, unaufgelöste Kandidaten zum Zeitpunkt `now` (Auswahl, Claim und Rückstand). */
function dueWhere(now: Date) {
  const staleBefore = new Date(now.getTime() - CLAIM_STALE_MS);
  const reconcileBefore = new Date(now.getTime() - RECONCILIATION_GRACE_MS);
  return {
    cleanedAt: null,
    createdAt: { lte: reconcileBefore },
    AND: [
      { OR: [{ cleanupClaimedAt: null }, { cleanupClaimedAt: { lte: staleBefore } }] },
      { OR: [{ immutable: false }, { retentionUntil: { lte: now } }] },
    ],
  };
}

interface StorageIdentityCandidate {
  id: string;
  tenantId: string;
  source: string;
  storageBucket: string;
  storageKey: string;
  storageVersionId: string;
}

/** Dauerhafter Bezug auf eine Speicheridentität; jede Tabelle mit Speicherort zählt. */
interface PersistedReference {
  kind:
    | 'document_version'
    | 'risk_analysis'
    | 'payroll_attachment'
    | 'portal_inbox_attachment'
    | 'dsgvo_export'
    | 'audit_archive';
  id: string;
  tenantId: string;
}

async function findPersistedReference(
  candidate: StorageIdentityCandidate,
  storageVersionId: string,
): Promise<PersistedReference | null> {
  const version = await prismaOwner.documentVersion.findFirst({
    where: {
      storageBucket: candidate.storageBucket,
      storageKey: candidate.storageKey,
      ...(storageVersionId
        ? {
            OR: [{ storageVersionId }, { storageVersionId: null }],
          }
        : {}),
    },
    select: { id: true, document: { select: { tenantId: true } } },
  });
  if (version) {
    return { kind: 'document_version', id: version.id, tenantId: version.document.tenantId };
  }
  // K-06: Risiko-Archiv und Engine-Rohergebnis verweisen ohne Versionsspalte auf
  // ihr Objekt. Jeder Versuch schreibt unter einem eigenen Schlüssel (bedingter
  // PUT, genau eine Version); jeder Bucket/Key-Treffer gilt deshalb als Bezug.
  const analysis = await prismaOwner.riskAnalysis.findFirst({
    where: {
      OR: [
        { rawResultBucket: candidate.storageBucket, rawResultKey: candidate.storageKey },
        { archiveBucket: candidate.storageBucket, archiveKey: candidate.storageKey },
      ],
    },
    select: { id: true, tenantId: true },
  });
  if (analysis) return { kind: 'risk_analysis', id: analysis.id, tenantId: analysis.tenantId };
  return findStagedReference(candidate);
}

/**
 * Anlagen und Pakete tragen ihren Speicherort ohne Dokumentversion. Anhänge der eingehenden
 * E-Mails fehlen hier: Ihre Schlüssel beginnen nicht mit `tenants/`, und einen solchen
 * Kandidaten schließt der Lauf als Vorfall ab, ohne zu löschen.
 */
async function findStagedReference(
  candidate: StorageIdentityCandidate,
): Promise<PersistedReference | null> {
  const where = { storageBucket: candidate.storageBucket, storageKey: candidate.storageKey };
  const select = { id: true, tenantId: true } as const;
  const payroll = await prismaOwner.payrollAttachment.findFirst({ where, select });
  if (payroll) return { kind: 'payroll_attachment', ...payroll };
  // Der Posteingang merkt seine Zwischenablage vor, solange die Zeile noch steht
  // (portal-inbox-cleanup): übernommen, abgelehnt oder als Entwurf abgelaufen.
  if (!candidate.source.startsWith('portal-inbox-')) {
    const inbox = await prismaOwner.portalInboxAttachment.findFirst({ where, select });
    if (inbox) return { kind: 'portal_inbox_attachment', ...inbox };
  }
  const paket = await prismaOwner.dsgvoExport.findFirst({
    where: { ...where, objectDeletedAt: null },
    select,
  });
  if (paket) return { kind: 'dsgvo_export', ...paket };
  const archive = await prismaOwner.auditArchive.findFirst({ where, select });
  return archive ? { kind: 'audit_archive', ...archive, id: String(archive.id) } : null;
}

async function settlePersistedReference(
  candidate: StorageIdentityCandidate,
  claimedAt: Date,
  persistedReference: PersistedReference,
): Promise<'REFERENCED' | 'INTEGRITY_INCIDENT'> {
  if (persistedReference.tenantId !== candidate.tenantId) {
    const updated = await prismaOwner.storageOrphan.updateMany({
      where: { id: candidate.id, cleanedAt: null, cleanupClaimedAt: claimedAt },
      data: {
        cleanupClaimedAt: null,
        cleanedAt: new Date(),
        resolution: 'INTEGRITY_INCIDENT',
        cleanupAttempts: { increment: 1 },
        cleanupError: 'INTEGRITY_CROSS_TENANT_STORAGE_REFERENCE',
      },
    });
    log.error(
      {
        component: 'storage-orphan-cleanup',
        orphanId: candidate.id,
        tenantId: candidate.tenantId,
        referencedTenantId: persistedReference.tenantId,
        referenceKind: persistedReference.kind,
        referenceId: persistedReference.id,
        storageBucket: candidate.storageBucket,
        storageKey: candidate.storageKey,
        storageVersionId: candidate.storageVersionId || null,
      },
      'cross-tenant storage reference integrity incident',
    );
    if (updated.count !== 1) {
      throw new Error('STORAGE_ORPHAN_REFERENCE_SETTLEMENT_CONFLICT');
    }
    return 'INTEGRITY_INCIDENT';
  }

  const updated = await prismaOwner.storageOrphan.updateMany({
    where: { id: candidate.id, cleanedAt: null, cleanupClaimedAt: claimedAt },
    data: {
      cleanupClaimedAt: null,
      cleanedAt: new Date(),
      resolution: 'REFERENCED',
      cleanupAttempts: { increment: 1 },
      cleanupError: null,
    },
  });
  if (updated.count !== 1) {
    throw new Error('STORAGE_ORPHAN_REFERENCE_SETTLEMENT_CONFLICT');
  }
  return 'REFERENCED';
}

async function findDueCandidates(now: Date, retryLater: readonly string[]) {
  return prismaOwner.storageOrphan.findMany({
    where: {
      ...dueWhere(now),
      // P-17: in diesem Lauf bereits versuchte, weiter offene Kandidaten nicht erneut ziehen.
      ...(retryLater.length > 0 ? { id: { notIn: [...retryLater] } } : {}),
    },
    select: {
      id: true,
      tenantId: true,
      source: true,
      storageBucket: true,
      storageKey: true,
      storageVersionId: true,
      sha256: true,
      sizeBytes: true,
      immutable: true,
      retentionUntil: true,
      intent: true,
      cleanupAttempts: true,
    },
    // DOC-UPLOAD-JOURNAL-001: Missing/ambiguous versions can remain unresolved.
    // Prioritize fewer attempts so a full failed batch cannot starve later
    // recoverable objects. Age and ID provide a deterministic order per round.
    orderBy: [{ cleanupAttempts: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    take: BATCH_SIZE,
  });
}

type Candidate = Awaited<ReturnType<typeof findDueCandidates>>[number];
type Settlement = 'deleted' | 'referenced' | 'incident' | 'absent' | 'unsettled';
type Outcome = Settlement | 'failed' | 'claim-lost';

/**
 * Bewertet einen geclaimten Kandidaten: Integritätsprüfung, Referenzprüfung,
 * ggf. Versions-Recovery und versionsgenaues Löschen. Wirft bei Fehlern; der
 * Aufrufer gibt den Claim dann frei und persistiert den Fehler.
 */
async function settleClaimedCandidate(candidate: Candidate, claimedAt: Date): Promise<Settlement> {
  const expectedTenantPrefix = `tenants/${candidate.tenantId}/`;
  if (
    !candidate.storageKey.startsWith(expectedTenantPrefix) ||
    NICHT_KANONISCH.test(candidate.storageKey)
  ) {
    const updated = await prismaOwner.storageOrphan.updateMany({
      where: { id: candidate.id, cleanedAt: null, cleanupClaimedAt: claimedAt },
      data: {
        cleanupClaimedAt: null,
        cleanedAt: new Date(),
        resolution: 'INTEGRITY_INCIDENT',
        cleanupAttempts: { increment: 1 },
        cleanupError: 'INTEGRITY_TENANT_KEY_PREFIX_MISMATCH',
      },
    });
    log.error(
      {
        component: 'storage-orphan-cleanup',
        orphanId: candidate.id,
        tenantId: candidate.tenantId,
        storageBucket: candidate.storageBucket,
        storageKey: candidate.storageKey,
      },
      'storage orphan tenant/key integrity incident',
    );
    return updated.count === 1 ? 'incident' : 'unsettled';
  }

  // Bei vorhandener Version-ID ist entweder die exakte Version oder eine
  // noch nicht finalisierte PENDING-Zeile mit identischem Bucket/Key ein
  // belastbarer Referenzhinweis. Ohne Version-ID ist jeder Bucket/Key-
  // Treffer konservativ als referenziert zu behandeln.
  const persistedReference = await findPersistedReference(candidate, candidate.storageVersionId);
  if (persistedReference) {
    const resolution = await settlePersistedReference(candidate, claimedAt, persistedReference);
    return resolution === 'REFERENCED' ? 'referenced' : 'incident';
  }

  let storageVersionId = candidate.storageVersionId;
  if (!storageVersionId) {
    // DOC-UPLOAD-JOURNAL-001 / DOC-VERSION-IMMUTABILITY-001: Ein
    // versionierter Key ohne gespeicherte Version-ID darf niemals nur mit
    // einem Delete-Marker verdeckt und danach als physisch geloescht
    // protokolliert werden. Recovery belegt genau eine Hash-/Groessen-
    // identische Version; Mehrdeutigkeit oder Abwesenheit bleiben sichtbar
    // fehlgeschlagen.
    const recovered = await recoverPreparedBytesCommit({
      tier: candidate.immutable ? 'GOBD' : 'NONE',
      tenantId: candidate.tenantId,
      targetBucket: candidate.storageBucket,
      targetKey: candidate.storageKey,
      sha256: Buffer.from(candidate.sha256),
      sizeBytes: candidate.sizeBytes,
      immutable: candidate.immutable,
      retentionUntil: candidate.retentionUntil,
      detectedMime: null,
    });
    if (!recovered && candidate.intent) return settleAbsentIntent(candidate, claimedAt);
    if (!recovered) throw new Error('STORAGE_ORPHAN_VERSION_NOT_RECOVERED');
    // Aus der Zeit, als `general` nicht versioniert war: Dort bindet das Journal die Nullversion.
    storageVersionId = recovered.storageVersionId ?? NULL_VERSION_ID;
    const bound = await prismaOwner.storageOrphan.updateMany({
      where: {
        id: candidate.id,
        cleanedAt: null,
        cleanupClaimedAt: claimedAt,
        storageVersionId: '',
      },
      data: { storageVersionId },
    });
    if (bound.count !== 1) {
      throw new Error('STORAGE_ORPHAN_VERSION_BIND_CONFLICT');
    }

    // Zwischen erster Referenzpruefung und Versionsbindung darf kein neuer
    // Dokumentbezug ueberholt werden. Nach der Bindung wird deshalb unter
    // der nun exakten Identitaet erneut konservativ geprueft.
    const lateReference = await findPersistedReference(
      { ...candidate, storageVersionId },
      storageVersionId,
    );
    if (lateReference) {
      const resolution = await settlePersistedReference(
        { ...candidate, storageVersionId },
        claimedAt,
        lateReference,
      );
      return resolution === 'REFERENCED' ? 'referenced' : 'incident';
    }
  }

  await deleteObjectVersion(candidate.storageBucket, candidate.storageKey, storageVersionId, {
    bypassGovernanceRetention: candidate.source === OHNE_NACHWEISFRIST,
  });
  const updated = await prismaOwner.storageOrphan.updateMany({
    where: { id: candidate.id, cleanedAt: null, cleanupClaimedAt: claimedAt },
    data: {
      cleanupClaimedAt: null,
      cleanedAt: new Date(),
      resolution: 'DELETED',
      cleanupAttempts: { increment: 1 },
      cleanupError: null,
    },
  });
  return updated.count === 1 ? 'deleted' : 'unsettled';
}

/**
 * K-06 / DOC-UPLOAD-JOURNAL-001: Eine vor dem Object-Write journalisierte
 * Absicht, unter deren festem Schluessel nach der Sicherheitsfrist weder eine
 * Version noch ein Delete-Marker existiert, wurde nie geschrieben (Abbruch vor
 * dem PUT oder gescheiterter PUT). Nichts ist zu loeschen; die Absicht wird
 * nachvollziehbar als ABSENT abgeschlossen. Nachtraeglich journalisierte
 * Orphans (intent = false) belegten dagegen bereits ein Objekt; ihr Fehlen
 * bleibt ein wiederholbarer Fehler zur Klaerung.
 */
async function settleAbsentIntent(candidate: Candidate, claimedAt: Date): Promise<Settlement> {
  const updated = await prismaOwner.storageOrphan.updateMany({
    where: {
      id: candidate.id,
      intent: true,
      storageVersionId: '',
      cleanedAt: null,
      cleanupClaimedAt: claimedAt,
    },
    data: {
      cleanupClaimedAt: null,
      cleanedAt: new Date(),
      resolution: 'ABSENT',
      cleanupAttempts: { increment: 1 },
      cleanupError: null,
    },
  });
  return updated.count === 1 ? 'absent' : 'unsettled';
}

/** Claimt einen Kandidaten atomar und bewertet ihn; Fehler geben den Claim frei. */
async function processCandidate(candidate: Candidate, now: Date): Promise<Outcome> {
  const claimedAt = new Date();
  const claim = await prismaOwner.storageOrphan.updateMany({
    where: { id: candidate.id, ...dueWhere(now) },
    data: { cleanupClaimedAt: claimedAt },
  });
  if (claim.count !== 1) return 'claim-lost';

  try {
    return await settleClaimedCandidate(candidate, claimedAt);
  } catch (error) {
    const updated = await prismaOwner.storageOrphan.updateMany({
      where: { id: candidate.id, cleanedAt: null, cleanupClaimedAt: claimedAt },
      data: {
        cleanupClaimedAt: null,
        cleanupAttempts: { increment: 1 },
        cleanupError: journalError(error),
      },
    });
    if (updated.count !== 1) return 'unsettled';
    if (candidate.cleanupAttempts >= 4) {
      log.warn(
        {
          component: 'storage-orphan-cleanup',
          orphanId: candidate.id,
          attempts: candidate.cleanupAttempts + 1,
          error: journalError(error),
        },
        'storage orphan repeatedly unresolved; operator investigation required',
      );
    }
    return 'failed';
  }
}

export interface StorageOrphanCleanupResult {
  claimed: number;
  deleted: number;
  referenced: number;
  incidents: number;
  /** K-06: Vorab-Absichten ohne je geschriebenes Objekt. */
  absent: number;
  failed: number;
  /** P-17: nach dem Lauf weiterhin fällige, unaufgelöste Kandidaten. */
  backlog: number;
  /** P-17: der Lauf endete am Zeitbudget oder wegen Herunterfahrens. */
  budgetExhausted: boolean;
  /** B14: Health-Kennzahl des Rückstands (Anzahl, ältester offener Kandidat, Läufe, Alarm). */
  backlogStatus: MaintenanceBacklogStatus;
}

type Totals = Pick<
  StorageOrphanCleanupResult,
  'claimed' | 'deleted' | 'referenced' | 'incidents' | 'absent' | 'failed'
>;

const OUTCOME_TOTAL: Partial<Record<Outcome, keyof Totals>> = {
  deleted: 'deleted',
  referenced: 'referenced',
  incident: 'incidents',
  absent: 'absent',
  failed: 'failed',
};

function earlier(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a < b ? a : b;
}

/**
 * P-17/B14: fällige, unaufgelöste Kandidaten je Tenant mit der Fälligkeit des
 * ältesten: Erstellung plus Sicherheitsfrist, bei Object-Lock-Objekten
 * frühestens das gespeicherte Retention-Ende (dueWhere wie Auswahl und Claim).
 */
async function measureBacklog(now: Date): Promise<TenantBacklog[]> {
  const due = dueWhere(now);
  const [regular, locked] = await Promise.all([
    prismaOwner.storageOrphan.groupBy({
      by: ['tenantId'],
      where: { ...due, immutable: false },
      _count: { _all: true },
      _min: { createdAt: true },
    }),
    prismaOwner.storageOrphan.groupBy({
      by: ['tenantId'],
      where: { ...due, immutable: true },
      _count: { _all: true },
      _min: { createdAt: true, retentionUntil: true },
    }),
  ]);
  const byTenant = new Map<string, TenantBacklog>();
  const add = (tenantId: string, count: number, dueAt: Date | null) => {
    const tenant = byTenant.get(tenantId) ?? { tenantId, count: 0, oldestDueAt: null };
    byTenant.set(tenantId, {
      tenantId,
      count: tenant.count + count,
      oldestDueAt: earlier(tenant.oldestDueAt, dueAt),
    });
  };
  const graceEnd = (createdAt: Date | null) =>
    createdAt ? new Date(createdAt.getTime() + RECONCILIATION_GRACE_MS) : null;
  for (const row of regular) add(row.tenantId, row._count._all, graceEnd(row._min.createdAt));
  for (const row of locked) {
    // Untere Schranke des ältesten Fälligkeitszeitpunkts max(Frist, Retention-Ende).
    const graceDue = graceEnd(row._min.createdAt);
    const retentionDue = row._min.retentionUntil;
    const dueAt =
      graceDue && retentionDue ? (graceDue > retentionDue ? graceDue : retentionDue) : graceDue;
    add(row.tenantId, row._count._all, dueAt);
  }
  return [...byTenant.values()];
}

/** Arbeitet einen Batch ab; false = Budget erschöpft, bevor alle Kandidaten dran waren. */
async function processBatch(
  candidates: readonly Candidate[],
  now: Date,
  budget: RunBudget,
  totals: Totals,
  retryLater: string[],
  run: TenantRun,
): Promise<boolean> {
  for (const candidate of candidates) {
    if (budget.exhausted()) return false;
    const step = await run.step({ tenantId: candidate.tenantId, orphanId: candidate.id }, () =>
      processCandidate(candidate, now),
    );
    if (!step.ok) {
      retryLater.push(candidate.id);
      continue;
    }
    const outcome = step.value;
    if (outcome !== 'claim-lost') totals.claimed += 1;
    const total = OUTCOME_TOTAL[outcome];
    if (total) totals[total] += 1;
    if (outcome === 'failed' || outcome === 'claim-lost' || outcome === 'unsettled') {
      retryLater.push(candidate.id);
    }
  }
  return true;
}

/**
 * Reconciliert journalisierte Storage-Kandidaten nach einer Sicherheitsfrist.
 * Referenzierte Objekte werden nur als aufgeloest markiert, nie geloescht.
 * Echte Orphans werden versionsgenau entfernt; Object-Lock-Objekte erst nach
 * dem gespeicherten Retention-Ende. Der Claim verhindert parallele Versuche.
 * K-06: Kandidaten sind auch offene Vorab-Absichten der Upload-Pfade; nie
 * geschriebene Absichten werden als ABSENT abgeschlossen.
 *
 * P-17: Ein Lauf zieht Batch um Batch, bis kein fälliger Kandidat mehr übrig
 * ist oder das Zeitbudget endet. Kandidaten, die in diesem Lauf scheiterten,
 * kommen erst im nächsten Lauf wieder an die Reihe. Der verbleibende Rückstand
 * (fällige, unaufgelöste Kandidaten inkl. gescheiterter) steht im Ergebnis.
 * B14: maintenance-backlog.ts leitet aus dem Rückstand je Tenant samt
 * Fälligkeit des ältesten Kandidaten die Health-Kennzahl `backlogStatus` ab und
 * alarmiert ab der dort definierten Schwelle.
 *
 * Ein nicht auflösbarer Kandidat steht mit seinem Fehler im Journal. Ein
 * unerwarteter Fehler (Datenbank) hält die übrigen nicht auf und beendet den
 * Lauf danach als Fehler; der Rückstand zählt dann erst mit dem letzten Versuch
 * als Lauf.
 */
export async function runStorageOrphanCleanup(
  now = new Date(),
  budget: RunBudget = startRunBudget(),
  { finalAttempt = true }: { finalAttempt?: boolean } = {},
): Promise<StorageOrphanCleanupResult> {
  const run = new TenantRun('storage-orphan-cleanup');
  const totals: Totals = {
    claimed: 0,
    deleted: 0,
    referenced: 0,
    incidents: 0,
    absent: 0,
    failed: 0,
  };
  const retryLater: string[] = [];
  let candidates = 0;
  let budgetExhausted = false;
  for (;;) {
    if (budget.exhausted()) {
      budgetExhausted = true;
      break;
    }
    const batch = await findDueCandidates(now, retryLater);
    candidates += batch.length;
    if (!(await processBatch(batch, now, budget, totals, retryLater, run))) {
      budgetExhausted = true;
      break;
    }
    // Ein nicht voller Batch enthielt alle fälligen Kandidaten dieses Laufs.
    if (batch.length < BATCH_SIZE) break;
  }
  if (!finalAttempt) run.throwIfFailed();
  const tenantBacklogs = await measureBacklog(now);
  const backlog = tenantBacklogs.reduce((sum, tenant) => sum + tenant.count, 0);
  const backlogStatus = await recordMaintenanceBacklog('storageOrphanCleanup', tenantBacklogs, now);

  const result: StorageOrphanCleanupResult = { ...totals, backlog, budgetExhausted, backlogStatus };
  log.info(
    { component: 'storage-orphan-cleanup', candidates, ...result },
    'storage orphan cleanup finished',
  );
  run.throwIfFailed();
  return result;
}

// Typ explizit: der Processor liest `closing` des eigenen Workers (P-17).
export const storageOrphanCleanupWorker: Worker<Record<string, never>> = createWorker<
  Record<string, never>
>(
  JOB_QUEUES.storageOrphanCleanup.name,
  async (job) =>
    runStorageOrphanCleanup(
      new Date(),
      startRunBudget({ stop: () => isWorkerClosing(storageOrphanCleanupWorker) }),
      { finalAttempt: isFinalAttempt(job) },
    ),
  { connection, concurrency: 1 },
);
