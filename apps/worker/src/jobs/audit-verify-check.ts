// =============================================================================
// audit-verify-check-Worker
//
// Verifiziert die Hash-Chain pro Tenant. Bei Bruch → SYSTEM_AUDIT_BREAK
// Notification an alle ADMIN/PARTNER. Idempotent (notify dedupliziert).
// P-04: täglich der Zuwachs ab dem Prüf-Checkpoint, periodisch bzw. manuell
// eine fortsetzbare Vollprüfung ab Genesis (packages/evidence/verify-checkpoint).
//
// S-01: Die Kettenprüfung selbst bleibt beim Owner-Client: Sie schreibt die
// Prüf-Checkpoints (audit_verify_checkpoint), auf denen die App-Rolle bewusst
// nur SELECT hat. Ergebnis, Vorgänger-/Recovery-Einstellungen und Hinweise
// liest und schreibt der Job über die App-Rolle im SYSTEM-Kontext des Tenants
// (withSystemContext, RLS).
// =============================================================================

import { createWorker } from '../worker-factory';
import { formatBerlinStamp } from '../date-util';
import { env } from '../env';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { deriveAuditCheckpointMacKey } from '@taxtronik/crypto';
import { withSystemContext, type TxClient } from '@taxtronik/db';
import { readTenantSettingValue, writeTenantSettingValue } from '@taxtronik/db/tenant-settings';
import { prismaOwner } from '../prisma-owner';
import {
  EvidenceService,
  AUDIT_VERIFY_RESULT_SETTING_KEY,
  AUDIT_RECOVERY_CHECKPOINT_SETTING_KEY,
  toPersistedVerifyResult,
  verifyChainWithCheckpoints,
  type CheckpointedVerifyOptions,
  type PersistedProgressAnchor,
  type PersistedRecoveryCheckpoint,
  type PersistedVerifyResult,
  type VerificationResult,
} from '@taxtronik/evidence';
import { requiresExternalTsa } from '@taxtronik/evidence/tsa-policy';
import { connection, type ChecksJob } from '../queues';
import { log } from '../logger';
import { notify } from '../notify';
import { errorMessage, isFinalAttempt, TenantRun } from '../tenant-run';
import { timestampPortFor } from '../tsa-port';

// RF-5: Produktivmodus → externe TSA verpflichtend (Self-Timestamp = harter
// Fail). Symmetrisch zur CLI (packages/evidence/src/cli/verify.ts) — vorher
// lief der tägliche Check immer ohne Policy-Prüfung und ein Self-Timestamp
// in Produktion wäre nie aufgefallen.
const requireExternalTsa = requiresExternalTsa(env.NODE_ENV, process.env['EVIDENCE_REQUIRE_TSA']);

// P-1/P-04: Der Prisma-Default (5 s) riss beim Walk P2028. Seit P-04 läuft
// jeder Prüfabschnitt (höchstens 5.000 Einträge bzw. 250 Rolling-Anker) in
// einer eigenen Transaktion; 120 s bleiben die großzügige Obergrenze je
// Abschnitt und für die unveränderte Recovery-Teilkettenprüfung.
const VERIFY_TX_OPTIONS = { timeout: 120_000, maxWait: 5_000 } as const;

// P-04 (AUDIT-VERIFY-ALERT-001): Täglich wird nur der Zuwachs ab dem
// Prüf-Checkpoint nachgerechnet. Liegt die letzte abgeschlossene Vollprüfung
// mindestens diese Frist zurück — und bei jedem manuellen Prüflauf —, beginnt
// eine Vollprüfung ab Genesis, die den Checkpoint bestätigen muss. Weil die
// vorige Vollprüfung erst nach Laufbeginn abschließt, ist das im täglichen Takt
// in der Regel der achte Lauf.
export const FULL_VERIFY_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
// Zeitbudget je Tenant und Lauf für die fortsetzbare Vollprüfung; der Rest
// folgt im nächsten Lauf ab dem gespeicherten Fortschritt.
export const FULL_VERIFY_BUDGET_MS = 10 * 60 * 1000;

export function checkpointedVerifyOptions(
  manual: boolean,
  progressAnchor: PersistedProgressAnchor | null = null,
): CheckpointedVerifyOptions {
  return {
    requireExternalTsa,
    // HMAC-Schlüssel der Prüf-Checkpoints: HKDF aus dem vorhandenen
    // Worker-Geheimnis (SECRET_BOX_KEY bzw. AUTH_SECRET), eigenes Info-Label.
    checkpointKey: deriveAuditCheckpointMacKey(),
    fullVerifyIntervalMs: FULL_VERIFY_INTERVAL_MS,
    fullVerifyBudgetMs: FULL_VERIFY_BUDGET_MS,
    forceFullVerify: manual,
    // B15: Fortschrittsanker des vorigen Laufs; ein älterer Checkpoint- oder
    // Vollprüfungsstand gilt danach als wieder eingespielt.
    progressAnchor,
  };
}

// P-1: Ergebnis des Laufs persistieren (tenant_setting `audit_verify_result`)
// — die Admin-Audit-Seite zeigt NUR dieses Ergebnis, statt bei jedem Render
// selbst die komplette Chain zu hashen.
async function persistVerifyResult(tenantId: string, result: PersistedVerifyResult): Promise<void> {
  await withSystemContext(tenantId, async (tx) => {
    await writeTenantSettingValue(tx, {
      tenantId,
      key: AUDIT_VERIFY_RESULT_SETTING_KEY,
      value: result,
    });
  });
}

// M-2/N-3: Tail-Truncation-Erkennung. Die höchste Audit-ID darf zwischen zwei
// Läufen NICHT schrumpfen — audit_log ist append-only, und die Archiv-Rotation
// entfernt nur die ältesten (niedrigsten) IDs, nie die neuesten. Ein kleinerer
// oder verschwundener Anker beweist gelöschte Spitzen-Einträge. Gibt die
// Alarm-Begründung zurück oder null, wenn alles monoton ist.
export function detectTailTruncation(
  prev: PersistedVerifyResult | null,
  newLastAuditId: bigint | null,
): string | null {
  if (!prev) return null; // erster Lauf — kein Anker
  const prevLast = prev.lastAuditId ? BigInt(prev.lastAuditId) : null;
  if (prevLast === null) return null; // kein früherer Anker (Altdatensatz/leer)
  if (newLastAuditId === null) {
    return `Audit-Kette ist leer, obwohl zuvor bis Audit-ID ${prevLast} geprüft wurde — Spitzen-Einträge gelöscht.`;
  }
  if (newLastAuditId < prevLast) {
    return `Höchste Audit-ID von ${prevLast} auf ${newLastAuditId} gesunken — die neuesten Einträge wurden gelöscht (Tail-Truncation).`;
  }
  return null;
}

/**
 * Same monotonicity guard for the append-only external anchor chain. Verifying
 * the remaining rows detects gaps in the middle, but deleting only the newest
 * anchor would otherwise merely look like a larger locally pending tail.
 */
export function detectAnchorTailTruncation(
  prev: PersistedVerifyResult | null,
  newLastAnchorId: bigint | null,
): string | null {
  if (!prev?.lastAnchorId) return null;
  const prevLast = BigInt(prev.lastAnchorId);
  if (newLastAnchorId === null) {
    return `Externe Anchor-Kette ist leer, obwohl zuvor bis Anchor-ID ${prevLast} geprüft wurde — externe Kettenspitze gelöscht.`;
  }
  if (newLastAnchorId < prevLast) {
    return `Höchste Anchor-ID von ${prevLast} auf ${newLastAnchorId} gesunken — externe Kettenspitze gelöscht (Tail-Truncation).`;
  }
  return null;
}

function detectMonotonicityBreaks(
  previous: PersistedVerifyResult | null,
  result: Pick<VerificationResult, 'firstBreak' | 'lastAuditId' | 'lastAnchorId'>,
): string[] {
  // Ein Hash-/Link-Bruch beendet den Walk vorzeitig; lastAuditId ist dann nur
  // die letzte GUTE ID und kein Ketten-Endpunkt. Seal-, Anchor- oder
  // Policy-Fehler entstehen dagegen nach einem vollstaendigen Audit-Walk und
  // duerfen die Monotoniepruefung nicht blind schalten.
  if (result.firstBreak) return [];
  return [
    detectTailTruncation(previous, result.lastAuditId),
    detectAnchorTailTruncation(previous, result.lastAnchorId),
  ].filter((reason): reason is string => !!reason);
}

/** AUDIT-VERIFY-ALERT-001: einmal beobachtete Spitzen nie zuruecksetzen. */
export function preserveMonotonicId(
  previous: string | null | undefined,
  measured: string | null | undefined,
): string | null {
  if (!previous) return measured ?? null;
  if (!measured) return previous;
  return BigInt(previous) >= BigInt(measured) ? previous : measured;
}

/** Text des Hinweises zu einem Befund (exportiert für Tests). */
export function auditBreakBody(
  result: Pick<VerificationResult, 'firstBreak' | 'sealBreaks' | 'anchorBreaks' | 'policyBreaks'>,
  monotonicityReason: string | null,
): string {
  if (result.firstBreak) {
    return `Erster Bruch bei Audit-ID ${result.firstBreak.auditId} (${formatBerlinStamp(new Date(result.firstBreak.occurredAt))})`;
  }
  return (
    monotonicityReason ??
    result.sealBreaks[0]?.reason ??
    result.anchorBreaks[0]?.reason ??
    result.policyBreaks[0] ??
    'Verifikation fehlgeschlagen.'
  );
}

function isTailTruncation(reason: string): boolean {
  return reason.includes('Tail-Truncation') || reason.includes('Spitzen-Einträge gelöscht');
}

/**
 * Ein Checkpoint darf nur den konkret davor dokumentierten historischen
 * Befund abgrenzen. Ein alter Checkpoint allein ist niemals Freifahrtschein
 * fuer einen neuen Fehler.
 */
export function acceptsPreviousTailRecovery(
  previous: PersistedVerifyResult | null,
  checkpoint: PersistedRecoveryCheckpoint | null,
): boolean {
  if (!previous || !checkpoint || previous.ok || previous.error) return false;
  if (!previous.policyBreaks.some(isTailTruncation)) return false;
  return Date.parse(checkpoint.createdAt) >= Date.parse(previous.checkedAt);
}

/** Meldet einen Ketten- oder Prüflauf-Fehler an aktive ADMIN/PARTNER (exportiert für Tests). */
export async function notifyAuditBreak(
  tenantId: string,
  input: { title?: string; body: string; resourceId: string | null },
): Promise<void> {
  await withSystemContext(tenantId, async (tx) => {
    const recipients = await tx.staffUser.findMany({
      where: {
        tenantId,
        active: true,
        roles: { some: { role: { in: ['ADMIN', 'PARTNER'] } } },
      },
      select: { id: true },
    });
    // R-11: Schlüssel inkl. resourceId (Bruchstelle). Der frühere Upsert
    // überschrieb resourceId einer offenen Meldung — das verbietet der
    // Scope-Trigger (Ressourcenlink unveränderlich); eine neue Bruchstelle
    // bekommt jetzt eine eigene Meldung.
    await notify(
      tx,
      recipients.map((rec) => ({
        tenantId,
        staffId: rec.id,
        kind: 'SYSTEM_AUDIT_BREAK' as const,
        title: input.title ?? `⚠ Audit-Hash-Chain gebrochen!`,
        body: input.body,
        href: `/staff/admin/audit`,
        resourceType: 'audit_log',
        resourceId: input.resourceId,
      })),
    );
  });
}

// M7: Tenant-Pagination. Bei vielen Tenants würde `findMany({})` ohne
// Limit alle Records in Memory laden, und die anschließende sequenzielle
// `evidenceService.verifyChain(tx, tenantId)`-Loop könnte Stunden laufen.
// Wir chunken in 50er-Blöcken; pro Chunk wird sequenziell verifiziert.
const TENANT_CHUNK_SIZE = 50;

async function loadTenantIdsChunked(): Promise<AsyncGenerator<string[]>> {
  async function* gen(): AsyncGenerator<string[]> {
    let cursor: string | undefined;
    while (true) {
      // S-01: Die mandantenübergreifende Tenant-Liste (nur IDs) liest der Owner-Client.
      const rows = await prismaOwner.tenant.findMany({
        select: { id: true },
        take: TENANT_CHUNK_SIZE,
        skip: cursor ? 1 : 0,
        ...(cursor ? { cursor: { id: cursor } } : {}),
        orderBy: { id: 'asc' },
      });
      if (rows.length === 0) return;
      yield rows.map((t) => t.id);
      if (rows.length < TENANT_CHUNK_SIZE) return;
      cursor = rows[rows.length - 1]!.id;
    }
  }
  return gen();
}

interface AuditVerifyEntry {
  tenantId: string;
  ok: boolean;
  broken?: string;
  /** Vollprüfung nach diesem Lauf noch nicht abgeschlossen. */
  fullVerificationPending?: boolean;
}

export interface TenantVerificationRun {
  checkedAt: Date;
  result: VerificationResult;
  recoveryResult: VerificationResult | null;
  recovered: boolean;
}

export interface TenantVerificationOutcome {
  persisted: PersistedVerifyResult;
  freshFailure: boolean;
  recovered: boolean;
  monotonicityReason: string | null;
  failureResult: VerificationResult;
}

async function loadPreviousVerifyResult(tenantId: string): Promise<PersistedVerifyResult | null> {
  const value = await withSystemContext(tenantId, (tx) =>
    readTenantSettingValue(tx, tenantId, AUDIT_VERIFY_RESULT_SETTING_KEY),
  );
  return (value ?? null) as PersistedVerifyResult | null;
}

async function verifyTenantChain(
  tenantId: string,
  previous: PersistedVerifyResult | null,
  checkedAt: Date,
  manual: boolean,
): Promise<TenantVerificationRun> {
  // F-12: reine Prüfung — in Produktion ohne Netz- oder DNS-Zugriff.
  const timestampPort = await timestampPortFor(tenantId, 'verify');
  const evidenceService = new EvidenceService(timestampPort);
  // P-04: Zuwachs ab Prüf-Checkpoint plus fällige Vollprüfung, je Abschnitt
  // eine Owner-Transaktion. Das Ergebnis hat dieselbe Bedeutung wie
  // verifyChain (kumulierte Zähler, geprüfte Kettenspitze, Brüche).
  // S-01: Owner-Client, weil der Prüflauf die Checkpoints schreibt (App-Rolle nur SELECT).
  const result = await verifyChainWithCheckpoints(
    evidenceService,
    (work) => prismaOwner.$transaction((tx) => work(tx), VERIFY_TX_OPTIONS),
    tenantId,
    checkpointedVerifyOptions(manual, previous?.progressAnchor ?? null),
  );
  const checkpointValue = await withSystemContext(tenantId, (tx) =>
    readTenantSettingValue(tx, tenantId, AUDIT_RECOVERY_CHECKPOINT_SETTING_KEY),
  );
  const checkpoint = (checkpointValue ?? null) as PersistedRecoveryCheckpoint | null;

  // AUDIT-VERIFY-ALERT-001: Ein Checkpoint allein unterdrueckt keinen Alarm.
  // Die konkrete Teilkette ab dem Checkpoint muss technisch intakt sein.
  let recoveryResult: VerificationResult | null = null;
  let recovered = false;
  if (checkpoint && result.firstBreak && result.firstBreak.auditId < BigInt(checkpoint.auditId)) {
    // S-01: Teilkettenprüfung derselben Prüfinstanz über den Owner-Client.
    recoveryResult = await prismaOwner.$transaction(
      (tx) =>
        evidenceService.verifyRecoverySegment(tx, tenantId, BigInt(checkpoint.auditId), {
          requireExternalTsa,
        }),
      VERIFY_TX_OPTIONS,
    );
    recovered = recoveryResult.ok;
  } else if (checkpoint && result.ok) {
    recovered = previous?.recovered === true || acceptsPreviousTailRecovery(previous, checkpoint);
  }
  return { checkedAt, result, recoveryResult, recovered };
}

/**
 * B15: Fortschrittsanker dieses Laufs (auch bei Befunden); fehlt er, prüft der
 * nächste Lauf ohne Monotonie-Vergleich.
 */
function runProgressAnchor(run: TenantVerificationRun): PersistedProgressAnchor | null {
  return run.result.incremental?.progressAnchor ?? null;
}

export function evaluateTenantVerification(
  previous: PersistedVerifyResult | null,
  run: TenantVerificationRun,
  requestId: string | null,
): TenantVerificationOutcome {
  const endpoint = run.recoveryResult
    ? {
        firstBreak: run.recoveryResult.firstBreak,
        lastAuditId: run.recoveryResult.lastAuditId,
        lastAnchorId: run.result.lastAnchorId,
      }
    : run.result;
  const monotonicityBreaks = detectMonotonicityBreaks(previous, endpoint);
  const monotonicityReason = monotonicityBreaks[0] ?? null;
  const recovered = monotonicityBreaks.length > 0 ? false : run.recovered;
  const freshFailure = monotonicityBreaks.length > 0 || (!run.result.ok && !recovered);
  const persistedOk = run.result.ok && monotonicityBreaks.length === 0 && !recovered;
  const failureResult =
    run.recoveryResult && !run.recoveryResult.ok ? run.recoveryResult : run.result;
  const base = toPersistedVerifyResult(failureResult, run.checkedAt);
  const carriedHistoricalBreaks = recovered ? (previous?.policyBreaks ?? []) : [];
  const measuredLastAuditId = endpoint.lastAuditId === null ? null : String(endpoint.lastAuditId);

  return {
    freshFailure,
    recovered,
    monotonicityReason,
    failureResult,
    persisted: {
      ...base,
      ok: persistedOk,
      checked: run.recoveryResult ? run.recoveryResult.checked : base.checked,
      // Ein negativer Lauf darf die gespeicherten Monotonie-Anker nie senken.
      lastAuditId: preserveMonotonicId(previous?.lastAuditId, measuredLastAuditId),
      lastAnchorId: preserveMonotonicId(
        previous?.lastAnchorId,
        run.result.lastAnchorId === null ? null : String(run.result.lastAnchorId),
      ),
      lastAnchoredAuditId: preserveMonotonicId(
        previous?.lastAnchoredAuditId,
        run.result.lastAnchoredAuditId === null ? null : String(run.result.lastAnchoredAuditId),
      ),
      policyBreaks: [
        ...new Set([...carriedHistoricalBreaks, ...base.policyBreaks, ...monotonicityBreaks]),
      ],
      requestId,
      recovered,
      progressAnchor: runProgressAnchor(run),
    },
  };
}

/**
 * P-04: Fortschritt einer nach diesem Lauf noch nicht abgeschlossenen
 * Vollprüfung (null = keine offen). Solange sie läuft, ist der Lauf nicht
 * abgeschlossen: keine Abschlussmeldung, offene Bruchmeldungen bleiben.
 */
export function pendingFullVerification(
  result: Pick<VerificationResult, 'incremental'>,
): { auditId: bigint; targetAuditId: bigint } | null {
  const running = result.incremental?.fullVerification;
  return running ? { auditId: running.auditId, targetAuditId: running.targetAuditId } : null;
}

/** Hinweis an den Auslöser eines manuellen Laufs, solange die Vollprüfung läuft. */
export function manualProgressMessage(progress: { auditId: bigint; targetAuditId: bigint }): {
  title: string;
  body: string;
} {
  return {
    title: 'Audit-Vollpruefung laeuft',
    body:
      `Manuelle Pruefung: Zuwachs geprueft, Vollpruefung ab Genesis bis Audit-ID ` +
      `${progress.auditId} von ${progress.targetAuditId}. Sie wird im naechsten Lauf ` +
      'fortgesetzt; die Abschlussmeldung folgt erst danach.',
  };
}

type NotificationTx = TxClient;

async function notifyManualRequester(
  tx: NotificationTx,
  input: { tenantId: string; requestedByStaffId: string | null },
  message: { title: string; body: string },
): Promise<void> {
  let recipients = input.requestedByStaffId
    ? await tx.staffUser.findMany({
        where: { tenantId: input.tenantId, id: input.requestedByStaffId, active: true },
        select: { id: true },
      })
    : await tx.staffUser.findMany({
        where: {
          tenantId: input.tenantId,
          active: true,
          roles: { some: { role: { in: ['ADMIN', 'PARTNER'] } } },
        },
        select: { id: true },
      });
  if (recipients.length === 0) {
    recipients = await tx.staffUser.findMany({
      where: {
        tenantId: input.tenantId,
        active: true,
        roles: { some: { role: { in: ['ADMIN', 'PARTNER'] } } },
      },
      select: { id: true },
    });
  }
  await notify(
    tx,
    recipients.map((recipient) => ({
      tenantId: input.tenantId,
      staffId: recipient.id,
      kind: 'SYSTEM_AUDIT_OK' as const,
      title: message.title,
      body: message.body,
      href: '/staff/admin/audit',
      resourceType: 'audit_log',
      resourceId: null,
    })),
  );
}

async function clearBreakAndNotifySuccess(input: {
  tenantId: string;
  manualSingleTenant: boolean;
  requestedByStaffId: string | null;
  recovered: boolean;
  result: VerificationResult;
}): Promise<void> {
  await withSystemContext(input.tenantId, async (tx) => {
    await tx.notification.updateMany({
      where: { tenantId: input.tenantId, kind: 'SYSTEM_AUDIT_BREAK', readAt: null },
      data: { readAt: new Date() },
    });
    if (!input.manualSingleTenant) return;
    await notifyManualRequester(tx, input, {
      title: input.recovered
        ? 'Audit-Chain mit Recovery-Checkpoint geprueft'
        : 'Audit-Chain intakt',
      body: input.recovered
        ? `Manuelle Pruefung abgeschlossen: historischer Bruch bleibt abgegrenzt, ${input.result.checked} Audit-Eintraege geprueft.`
        : `Manuelle Pruefung abgeschlossen: ${input.result.checked} Audit-Eintraege und ${input.result.sealsChecked} Siegel geprueft.`,
    });
  }).catch((error) =>
    log.warn(
      { tenantId: input.tenantId, err: (error as Error).message },
      'audit-verify: clear-notification failed',
    ),
  );
}

/** Manueller Lauf mit noch laufender Vollprüfung: nur Fortschritt melden. */
async function notifyFullVerificationRunning(input: {
  tenantId: string;
  manualSingleTenant: boolean;
  requestedByStaffId: string | null;
  progress: { auditId: bigint; targetAuditId: bigint };
}): Promise<void> {
  if (!input.manualSingleTenant) return;
  await withSystemContext(input.tenantId, (tx) =>
    notifyManualRequester(tx, input, manualProgressMessage(input.progress)),
  ).catch((error) =>
    log.warn(
      { tenantId: input.tenantId, err: (error as Error).message },
      'audit-verify: progress-notification failed',
    ),
  );
}

/**
 * Ergebnis eines mit Exception abgebrochenen Laufs. Die Monotonie-Anker des
 * vorigen Ergebnisses (höchste Audit-/Anchor-ID, B15-Fortschrittsanker)
 * bleiben erhalten, sonst prüfte der Folgelauf blind.
 */
export function failedRunVerifyResult(input: {
  checkedAt: Date;
  requestId: string | null;
  previous: PersistedVerifyResult | null;
  errorMessage: string;
}): PersistedVerifyResult {
  return {
    checkedAt: input.checkedAt.toISOString(),
    requestId: input.requestId,
    ok: false,
    checked: 0,
    lastAuditId: input.previous?.lastAuditId ?? null,
    lastAnchorId: input.previous?.lastAnchorId ?? null,
    lastAnchoredAuditId: input.previous?.lastAnchoredAuditId ?? null,
    sealsChecked: 0,
    sealBreaks: 0,
    policyBreaks: [],
    firstBreak: null,
    error: input.errorMessage,
    recovered: false,
    progressAnchor: input.previous?.progressAnchor ?? null,
  };
}

/**
 * Abgebrochener Prüflauf: Der Fehlerstatus steht nach jedem Versuch fest, der
 * Hinweis folgt erst nach dem letzten. Den Job beendet der Aufrufer als Fehler.
 */
async function handleTenantVerifyError(input: {
  tenantId: string;
  requestId: string | null;
  previous: PersistedVerifyResult | null;
  error: unknown;
  finalAttempt: boolean;
}): Promise<void> {
  const reason = errorMessage(input.error);
  await persistVerifyResult(
    input.tenantId,
    failedRunVerifyResult({
      checkedAt: new Date(),
      requestId: input.requestId,
      previous: input.previous,
      errorMessage: reason,
    }),
  ).catch((error) =>
    log.warn(
      { tenantId: input.tenantId, err: (error as Error).message },
      'audit-verify: persist failed',
    ),
  );
  if (!input.finalAttempt) return;
  await notifyAuditBreak(input.tenantId, {
    title: '⚠ Audit-Prüflauf fehlgeschlagen!',
    body: `Audit-Prueflauf fehlgeschlagen: ${reason}`,
    // Eigener Schlüssel: Ein ungelesener Befund ohne Bruchstelle (Siegel, Anker,
    // Policy) trägt null und würde sonst durch diesen Text ersetzt.
    resourceId: 'pruefabbruch',
  }).catch((error) =>
    log.warn(
      { tenantId: input.tenantId, err: (error as Error).message },
      'audit-verify: notify failed',
    ),
  );
}

async function processAuditVerifyTenant(input: {
  tenantId: string;
  requestId: string | null;
  manualSingleTenant: boolean;
  requestedByStaffId: string | null;
  finalAttempt: boolean;
}): Promise<AuditVerifyEntry> {
  let previous: PersistedVerifyResult | null = null;
  try {
    const checkedAt = new Date();
    previous = await loadPreviousVerifyResult(input.tenantId);
    const run = await verifyTenantChain(
      input.tenantId,
      previous,
      checkedAt,
      input.manualSingleTenant,
    );
    const outcome = evaluateTenantVerification(previous, run, input.requestId);
    await persistVerifyResult(input.tenantId, outcome.persisted);

    if (outcome.freshFailure) {
      await notifyAuditBreak(input.tenantId, {
        body: auditBreakBody(outcome.failureResult, outcome.monotonicityReason),
        resourceId: outcome.failureResult.firstBreak
          ? String(outcome.failureResult.firstBreak.auditId)
          : null,
      });
      return {
        tenantId: input.tenantId,
        ok: false,
        broken: outcome.failureResult.firstBreak
          ? String(outcome.failureResult.firstBreak.auditId)
          : 'unknown',
      };
    }

    const progress = pendingFullVerification(run.result);
    if (progress) {
      // Vollprüfung nicht abgeschlossen: keine Abschlussmeldung, offene
      // Bruchmeldungen bleiben bis zu einem abgeschlossenen sauberen Lauf.
      await notifyFullVerificationRunning({ ...input, progress });
      return { tenantId: input.tenantId, ok: true, fullVerificationPending: true };
    }
    await clearBreakAndNotifySuccess({
      tenantId: input.tenantId,
      manualSingleTenant: input.manualSingleTenant,
      requestedByStaffId: input.requestedByStaffId,
      recovered: outcome.recovered,
      result: run.result,
    });
    return { tenantId: input.tenantId, ok: true };
  } catch (error) {
    // P-04: Kein Lauf wird übersprungen. Ein paralleler Lauf desselben Tenants
    // wird im Prüflauf selbst übernommen; jede Exception ist ein Alarm.
    await handleTenantVerifyError({ ...input, previous, error });
    throw error;
  }
}

async function* singleTenantBatch(tenantId: string): AsyncGenerator<string[]> {
  yield [tenantId];
}

async function tenantBatchesFor(tenantId: string | undefined): Promise<AsyncGenerator<string[]>> {
  if (tenantId) return singleTenantBatch(tenantId);
  return loadTenantIdsChunked();
}

export const auditVerifyWorker = createWorker<ChecksJob>(
  JOB_QUEUES.auditVerify.name,
  async (job) => {
    const results: AuditVerifyEntry[] = [];
    const run = new TenantRun('audit-verify-check');
    const finalAttempt = isFinalAttempt(job);
    const tenantBatches = await tenantBatchesFor(job.data.tenantId);
    for await (const tenantIds of tenantBatches) {
      await run.forEachTenant(tenantIds, async (tenantId) => {
        results.push(
          await processAuditVerifyTenant({
            tenantId,
            requestId: job.data.requestId ?? null,
            manualSingleTenant: Boolean(job.data.tenantId),
            requestedByStaffId: job.data.requestedByStaffId ?? null,
            finalAttempt,
          }),
        );
      });
    }
    log.info({ results, failed: run.failed }, 'audit-verify: done');
    // Nur abgebrochene Prüfläufe; ein Kettenbefund ist gemeldet und endgültig.
    run.throwIfFailed();
    return { results };
  },
  { connection, concurrency: 1 },
);
