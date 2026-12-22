// =============================================================================
// Dateityp je Dokumentversion für den Bestand nachtragen.
//
// Seit Migration 20261222121000 trägt jede neue Fassung den Typ ihrer eigenen
// Bytes (document_version.mime_type). Bestandsfassungen haben dort NULL und
// fallen auf document.mime_type zurück. Für Dokumente mit nur einer Fassung ist
// das richtig. Bei mehreren Fassungen gilt der Dokumenttyp nur für eine davon:
// Eine PDF als Fassung 2 eines Word-Dokuments käme weiter als Word-Datei zurück.
//
// Kandidaten sind deshalb alle Fassungen ohne Typ von Dokumenten mit mehr als
// einer Fassung (geprüfte Fassungen, auch im Papierkorb; nicht während einer
// GwG-Vernichtung). Je Kandidat: Bytes mit Längen- und SHA-256-Prüfung laden,
// Typ wie beim Upload aus dem Inhalt bestimmen (detectContentMime) und nur für
// dieselbe Fassung mit unverändertem Hash speichern. Geändert wird allein
// mime_type; Inhalt, Hash, Speicherort, Frist und Scanstatus bleiben unberührt.
//
// Ohne erkennbare Signatur (Text, CSV, altes Office) bleibt der Dokumenttyp,
// sofern er zutreffen kann; sonst gilt application/octet-stream (resolveMime).
//
// Idempotent und wiederaufnehmbar: Der Zustand liegt allein in der Spalte. Je
// Tenant in Stapeln (Keyset nach Fassungs-ID) unter der App-Rolle mit RLS; nur
// die Tenant-Liste liest der Owner. Ein Lauf endet am Zeitbudget der
// Wartungsjobs oder nach drei Speicherfehlern in Folge. Fehlende oder
// abweichende Objekte bleiben offen, halten den Lauf aber nicht auf.
// Fachkatalog: DOC-VERSION-IMMUTABILITY-001
// =============================================================================

import type { Worker } from 'bullmq';
import { Prisma } from '@prisma/client';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { withSystemContext, type TxClient } from '@taxtronik/db';
import {
  detectContentMime,
  fetchVerifiedObjectBytes,
  isSignatureMime,
  MAX_UPLOAD_BYTES,
  StoredObjectError,
} from '@taxtronik/storage';
import { createWorker } from '../worker-factory';
import { connection } from '../queues';
import { prismaOwner } from '../prisma-owner';
import { log } from '../logger';
import { isWorkerClosing, startRunBudget, type RunBudget } from '../run-budget';
import { errorMessage, TenantRun } from '../tenant-run';

const JOB = 'document-version-mime-backfill';
export const DOCUMENT_VERSION_MIME_BATCH_SIZE = 50;
/** So viele Speicherfehler in Folge beenden den Lauf. */
export const MAX_CONSECUTIVE_FAILURES = 3;
/** Fehlerklassen des Objektspeichers für ein nicht (mehr) vorhandenes Objekt. */
const MISSING_OBJECT_ERRORS = new Set(['NoSuchKey', 'NoSuchVersion', 'NotFound']);

interface Candidate {
  versionId: string;
  documentId: string;
  storageBucket: string;
  storageKey: string;
  storageVersionId: string | null;
  sha256: Uint8Array;
  sizeBytes: bigint;
  documentMime: string;
  /** Der Dokumenttyp stammt aus genau dieser Fassung. */
  ownsDocumentMime: boolean;
}

/** Offene Kandidaten eines Tenants (Auswahl und Rückstand teilen die Bedingung). */
function openCandidates(tenantId: string): Prisma.Sql {
  return Prisma.sql`
      FROM "document_version" v
      JOIN "document" d ON d."id" = v."document_id"
     WHERE d."tenant_id" = ${tenantId}::uuid
       AND v."mime_type" IS NULL
       AND EXISTS (
         SELECT 1 FROM "document_version" f
          WHERE f."document_id" = d."id" AND f."version_no" >= 2
       )
       AND d."gwg_destroyed_at" IS NULL
       AND d."gwg_destruction_requested_at" IS NULL
       AND v."scan_status" = 'CLEAN'
       AND v."scan_completed_at" IS NOT NULL
       AND v."size_bytes" <= ${BigInt(MAX_UPLOAD_BYTES)}`;
}

function findCandidatesTx(
  tx: TxClient,
  tenantId: string,
  after: string | null,
): Promise<Candidate[]> {
  // Portalformulare setzten den Dokumenttyp früher bei jeder Neufassung um; dort
  // sagt er nichts über die erste Fassung.
  return tx.$queryRaw<Candidate[]>`
    SELECT v."id" AS "versionId", d."id" AS "documentId",
           v."storage_bucket" AS "storageBucket", v."storage_key" AS "storageKey",
           v."storage_version_id" AS "storageVersionId", v."sha256",
           v."size_bytes" AS "sizeBytes", d."mime_type" AS "documentMime",
           (v."version_no" = 1 AND d."form_submission_id" IS NULL) AS "ownsDocumentMime"
    ${openCandidates(tenantId)}
       AND (${after}::uuid IS NULL OR v."id" > ${after}::uuid)
     ORDER BY v."id"
     LIMIT ${DOCUMENT_VERSION_MIME_BATCH_SIZE}`;
}

async function countBacklogTx(tx: TxClient, tenantId: string): Promise<number> {
  const [row] = await tx.$queryRaw<Array<{ open: bigint }>>`
    SELECT count(*) AS "open" ${openCandidates(tenantId)}`;
  return Number(row?.open ?? 0);
}

/**
 * Typ der Fassung. Lässt er sich am Inhalt nicht erkennen, gilt der Dokumenttyp,
 * wenn er von dieser Fassung stammt oder selbst keine Signatur hat (Text, CSV,
 * altes Office). Ein PDF-, Bild- oder OOXML-Typ ist ohne Signatur widerlegt.
 */
function resolveMime(bytes: Buffer, candidate: Candidate): string {
  const detected = detectContentMime(bytes);
  if (detected) return detected;
  return candidate.ownsDocumentMime || !isSignatureMime(candidate.documentMime)
    ? candidate.documentMime
    : 'application/octet-stream';
}

/** Speichert nur für dieselbe, noch typlose Fassung; liefert, ob das zutraf. */
async function settleCandidate(
  tenantId: string,
  candidate: Candidate,
  mime: string,
): Promise<boolean> {
  const updated = await withSystemContext(
    tenantId,
    (tx) => tx.$executeRaw`
      UPDATE "document_version"
         SET "mime_type" = ${mime}
       WHERE "id" = ${candidate.versionId}::uuid
         AND "document_id" = ${candidate.documentId}::uuid
         AND "mime_type" IS NULL
         AND "sha256" = ${Buffer.from(candidate.sha256)}`,
  );
  return updated === 1;
}

type Outcome = 'stamped' | 'unavailable' | 'skipped' | 'failed';

/** Bytes der Fassung oder der Ausgang, wenn sie nicht verwertbar sind. */
async function readCandidateBytes(
  tenantId: string,
  candidate: Candidate,
): Promise<Buffer | 'unavailable' | 'failed'> {
  try {
    return await fetchVerifiedObjectBytes(
      {
        bucket: candidate.storageBucket,
        key: candidate.storageKey,
        versionId: candidate.storageVersionId,
      },
      { sizeBytes: candidate.sizeBytes, sha256: Buffer.from(candidate.sha256) },
    );
  } catch (error) {
    const fields = {
      component: JOB,
      tenantId,
      documentId: candidate.documentId,
      versionId: candidate.versionId,
      err: errorMessage(error).slice(0, 500),
    };
    const missing = error instanceof Error && MISSING_OBJECT_ERRORS.has(error.name);
    if (missing || (error instanceof StoredObjectError && error.integrityViolation)) {
      log.error(fields, `${JOB}: gespeichertes Objekt fehlt oder weicht von der Version ab`);
      return 'unavailable';
    }
    log.warn(fields, `${JOB}: Objekt nicht lesbar, nächster Lauf versucht es erneut`);
    return 'failed';
  }
}

async function processCandidate(tenantId: string, candidate: Candidate): Promise<Outcome> {
  const bytes = await readCandidateBytes(tenantId, candidate);
  if (typeof bytes === 'string') return bytes;
  const stamped = await settleCandidate(tenantId, candidate, resolveMime(bytes, candidate));
  return stamped ? 'stamped' : 'skipped';
}

export interface DocumentVersionMimeBackfillResult {
  /** Bearbeitete Kandidaten. */
  examined: number;
  /** Typ gespeichert. */
  stamped: number;
  /** Objekt fehlt oder weicht von Länge/SHA-256 der Fassung ab: bleibt offen. */
  unavailable: number;
  /** Fassung zwischenzeitlich geändert oder bereits nachgetragen. */
  skipped: number;
  /** Speicherfehler: bleibt für den nächsten Lauf offen. */
  failed: number;
  /** Nach dem Lauf weiterhin offene Kandidaten (alle Tenants). */
  backlog: number;
  /** Der Lauf endete am Zeitbudget oder wegen Herunterfahrens. */
  budgetExhausted: boolean;
  /** Der Lauf endete nach MAX_CONSECUTIVE_FAILURES Fehlern in Folge. */
  aborted: boolean;
}

type Totals = Pick<
  DocumentVersionMimeBackfillResult,
  'examined' | 'stamped' | 'unavailable' | 'skipped' | 'failed'
>;
type TenantStop = 'done' | 'budget' | 'aborted';

/** Arbeitet die offenen Kandidaten eines Tenants in Stapeln ab. */
async function processTenant(
  tenantId: string,
  budget: RunBudget,
  totals: Totals,
  streak: { failures: number },
): Promise<TenantStop> {
  let after: string | null = null;
  for (;;) {
    if (budget.exhausted()) return 'budget';
    const cursor: string | null = after;
    const batch: Candidate[] = await withSystemContext(tenantId, (tx) =>
      findCandidatesTx(tx, tenantId, cursor),
    );
    for (const candidate of batch) {
      if (budget.exhausted()) return 'budget';
      const outcome = await processCandidate(tenantId, candidate);
      totals.examined += 1;
      totals[outcome] += 1;
      streak.failures = outcome === 'failed' ? streak.failures + 1 : 0;
      if (streak.failures >= MAX_CONSECUTIVE_FAILURES) return 'aborted';
      after = candidate.versionId;
    }
    // Ein nicht voller Stapel enthielt alle offenen Kandidaten dieses Tenants.
    if (batch.length < DOCUMENT_VERSION_MIME_BATCH_SIZE) return 'done';
  }
}

/**
 * Ein Lauf über alle Tenants (geplanter Job) oder nur über `scope.tenantIds`
 * (gezielter Lauf, Tests). `run` sammelt Fehler einzelner Tenants; der Job
 * beendet den Lauf danach als fehlgeschlagen.
 */
export async function runDocumentVersionMimeBackfill(
  budget: RunBudget = startRunBudget(),
  scope: { tenantIds?: readonly string[] } = {},
  run = new TenantRun(JOB),
): Promise<DocumentVersionMimeBackfillResult> {
  const totals: Totals = { examined: 0, stamped: 0, unavailable: 0, skipped: 0, failed: 0 };
  // S-01: Die mandantenübergreifende Tenant-Liste (nur IDs) liest der Owner-Client;
  // Kandidaten und Ergebnisse laufen je Tenant über die App-Rolle.
  const tenants = await prismaOwner.tenant.findMany({
    where: scope.tenantIds ? { id: { in: [...scope.tenantIds] } } : {},
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  const streak = { failures: 0 };
  const progress: { stop: TenantStop } = { stop: 'done' };
  await run.forEachTenant(
    tenants.map(({ id }) => id),
    async (id) => {
      if (progress.stop !== 'done') return;
      progress.stop = await processTenant(id, budget, totals, streak);
    },
  );
  let backlog = 0;
  for (const { id } of tenants) {
    const open = await run.step(
      { tenantId: id },
      () => withSystemContext(id, (tx) => countBacklogTx(tx, id)),
      'Rückstand nicht ermittelt',
    );
    if (open.ok) backlog += open.value;
  }
  const result: DocumentVersionMimeBackfillResult = {
    ...totals,
    backlog,
    budgetExhausted: progress.stop === 'budget',
    aborted: progress.stop === 'aborted',
  };
  log[result.aborted ? 'warn' : 'info']({ component: JOB, ...result }, `${JOB} finished`);
  return result;
}

// Typ explizit: der Processor liest `closing` des eigenen Workers (P-17).
export const documentVersionMimeBackfillWorker: Worker<Record<string, never>> = createWorker<
  Record<string, never>
>(
  JOB_QUEUES.documentVersionMimeBackfill.name,
  async () => {
    const run = new TenantRun(JOB);
    const result = await runDocumentVersionMimeBackfill(
      startRunBudget({ stop: () => isWorkerClosing(documentVersionMimeBackfillWorker) }),
      {},
      run,
    );
    run.throwIfFailed();
    if (result.aborted) {
      throw new Error(
        `${JOB}: nach ${MAX_CONSECUTIVE_FAILURES} Speicherfehlern in Folge abgebrochen, ` +
          `${result.backlog} offen`,
      );
    }
    return result;
  },
  { connection, concurrency: 1 },
);
