// =============================================================================
// pdf-page-count-backfill: Seitenzahl von PDF-Ausweisquellen nachtragen (P-13)
//
// Die Prüfung eines Ausweisausschnitts braucht bei PDFs die Seitenzahl der
// gebundenen Version. Sie wird beim Upload gespeichert
// (document_version.pdf_page_count); fehlt sie, zählt die Prüfung vor ihrer
// gesperrten Transaktion (Download, Hashprüfung, Lesedienst). Dieser Job
// trägt den Wert für Versionen ohne Zählung nach: Altbestand vor Migration
// 20261005140000, nachträglich als GwG-Beleg eingestufte Dokumente und beim
// Upload nicht lesbare Dateien.
//
// Kandidaten sind genau die Versionen, die die Ausschnittsprüfung als PDF-Quelle
// zählen würde (loadIdentitySourceTx in apps/web/src/server/gwg/identity-source.ts):
// neueste Version eines nicht gelöschten, nicht in Vernichtung befindlichen
// GwG-Belegs, die selbst eine PDF ist (Typ der Version, sonst der des
// Dokuments), CLEAN mit Objektversion, höchstens 25 MiB. Ausgelassen werden Belege, die einem Ausweissatz zugeordnet sind
// (gwg_id_document): Deren Versionen sperrt block_version_during_gwg_destruction
// gegen jede Änderung; ihre Seitenzahl zählt die Prüfung weiter vorab.
//
// Je Kandidat: Bytes mit Längen- und SHA-256-Prüfung laden, im Lesedienst
// zählen (derselbe Auftrag wie beim Upload), Ergebnis nur für dieselbe Version
// mit unverändertem Hash und unveränderter Objektversion speichern. Gezählte
// und nicht lesbare Versionen (auch Hashabweichungen) erhalten
// pdf_page_count_checked_at und kommen nicht wieder; ohne verwertbares Ergebnis
// (Objektspeicher oder Lesedienst gestört) bleibt die Version für den nächsten Lauf offen.
//
// Idempotent und wiederaufnehmbar: Der Zustand liegt allein in den beiden
// Spalten; ein abgebrochener Lauf setzt beim nächsten an den offenen Versionen
// an. Je Tenant in Stapeln (Keyset nach Dokument-ID) unter der App-Rolle mit
// RLS (withSystemContext); nur die Tenant-Liste liest der Owner. Ein Lauf endet
// am Zeitbudget der Wartungsjobs (P-17) oder nach drei Speicher- bzw.
// Lesedienstfehlern in Folge und meldet den verbleibenden Rückstand. Der Abbruch
// nach der Fehlerserie und Datenbankfehler einzelner Tenants beenden den Job als
// Fehler (TenantRun): BullMQ wiederholt ihn und die Ops-Ansicht zeigt ihn.
// =============================================================================

import type { Worker } from 'bullmq';
import { Prisma } from '@prisma/client';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { withSystemContext, type TxClient } from '@taxtronik/db';
import { LesedienstFehler, zaehlePdfSeiten } from '@taxtronik/lesedienst';
import { fetchVerifiedObjectBytes, StoredObjectError } from '@taxtronik/storage';
import { isMissingObject } from '@taxtronik/storage/errors';
import { createWorker } from '../worker-factory';
import { connection } from '../queues';
import { prismaOwner } from '../prisma-owner';
import { log } from '../logger';
import { isWorkerClosing, startRunBudget, type RunBudget } from '../run-budget';
import { TenantRun } from '../tenant-run';

export const PDF_PAGE_COUNT_BATCH_SIZE = 50;
/** Größte Ausweisquelle, die die Ausschnittsprüfung annimmt (loadIdentitySourceTx). */
export const IDENTITY_SOURCE_MAX_BYTES = 25 * 1024 * 1024;
/** So viele Speicher- bzw. Lesedienstfehler in Folge beenden den Lauf. */
export const MAX_CONSECUTIVE_FAILURES = 3;

interface Candidate {
  documentId: string;
  versionId: string;
  storageBucket: string;
  storageKey: string;
  storageVersionId: string;
  sha256: Uint8Array;
  sizeBytes: bigint;
}

/** Offene Kandidaten eines Tenants (Auswahl und Rückstand teilen die Bedingung). */
function openCandidates(tenantId: string): Prisma.Sql {
  return Prisma.sql`
      FROM "document" d
      CROSS JOIN LATERAL (
        SELECT dv.* FROM "document_version" dv
         WHERE dv."document_id" = d."id"
         ORDER BY dv."version_no" DESC
         LIMIT 1
      ) v
     WHERE d."tenant_id" = ${tenantId}::uuid
       AND d."classification" = 'GWG_EVIDENCE'
       AND COALESCE(v."mime_type", d."mime_type") = 'application/pdf'
       AND d."deleted_at" IS NULL
       AND d."gwg_destroyed_at" IS NULL
       AND d."gwg_destruction_requested_at" IS NULL
       AND NOT EXISTS (SELECT 1 FROM "gwg_id_document" g WHERE g."document_id" = d."id")
       AND v."pdf_page_count" IS NULL
       AND v."pdf_page_count_checked_at" IS NULL
       AND v."scan_status" = 'CLEAN'
       AND v."scan_completed_at" IS NOT NULL
       AND v."storage_version_id" IS NOT NULL
       AND v."storage_version_id" <> ''
       AND v."size_bytes" <= ${BigInt(IDENTITY_SOURCE_MAX_BYTES)}`;
}

function findCandidatesTx(
  tx: TxClient,
  tenantId: string,
  after: string | null,
): Promise<Candidate[]> {
  return tx.$queryRaw<Candidate[]>`
    SELECT d."id" AS "documentId", v."id" AS "versionId",
           v."storage_bucket" AS "storageBucket", v."storage_key" AS "storageKey",
           v."storage_version_id" AS "storageVersionId", v."sha256",
           v."size_bytes" AS "sizeBytes"
    ${openCandidates(tenantId)}
       AND (${after}::uuid IS NULL OR d."id" > ${after}::uuid)
     ORDER BY d."id"
     LIMIT ${PDF_PAGE_COUNT_BATCH_SIZE}`;
}

async function countBacklogTx(tx: TxClient, tenantId: string): Promise<number> {
  const [row] = await tx.$queryRaw<Array<{ open: bigint }>>`
    SELECT count(*) AS "open" ${openCandidates(tenantId)}`;
  return Number(row?.open ?? 0);
}

/**
 * Speichert das Ergebnis nur für dieselbe, noch ungeprüfte Version mit
 * unveränderter Speicheridentität; `pages === null` markiert „nicht lesbar“.
 * Liefert, ob genau diese Zeile aktualisiert wurde.
 */
async function settleCandidate(
  tenantId: string,
  candidate: Candidate,
  pages: number | null,
): Promise<boolean> {
  const updated = await withSystemContext(
    tenantId,
    (tx) => tx.$executeRaw`
      UPDATE "document_version"
         SET "pdf_page_count" = ${pages}::integer,
             "pdf_page_count_checked_at" = now()
       WHERE "id" = ${candidate.versionId}::uuid
         AND "document_id" = ${candidate.documentId}::uuid
         AND "pdf_page_count" IS NULL
         AND "pdf_page_count_checked_at" IS NULL
         AND "sha256" = ${Buffer.from(candidate.sha256)}
         AND "storage_version_id" = ${candidate.storageVersionId}`,
  );
  return updated === 1;
}

type Outcome = 'counted' | 'unreadable' | 'integrity' | 'unavailable' | 'skipped' | 'failed';

function logFields(tenantId: string, candidate: Candidate) {
  return {
    component: 'pdf-page-count-backfill',
    tenantId,
    documentId: candidate.documentId,
    versionId: candidate.versionId,
  };
}

function errorMessage(error: unknown): string | null {
  return error instanceof Error ? error.message.slice(0, 500) : null;
}

/** Bytes der Version oder der Ausgang, wenn sie nicht verwertbar sind. */
async function readCandidateBytes(
  tenantId: string,
  candidate: Candidate,
): Promise<Buffer | 'integrity' | 'unavailable' | 'failed'> {
  try {
    return await fetchVerifiedObjectBytes(
      {
        bucket: candidate.storageBucket,
        key: candidate.storageKey,
        versionId: candidate.storageVersionId,
      },
      { sizeBytes: candidate.sizeBytes, sha256: Buffer.from(candidate.sha256) },
      { maxBytes: IDENTITY_SOURCE_MAX_BYTES },
    );
  } catch (error) {
    if (error instanceof StoredObjectError && error.integrityViolation) {
      // Die Ausschnittsprüfung lehnt diese Quelle ohnehin als geänderte Datei ab.
      log.error(
        { ...logFields(tenantId, candidate), reason: error.reason },
        'pdf-page-count-backfill: gespeichertes Objekt weicht von der Version ab',
      );
      return 'integrity';
    }
    if (isMissingObject(error)) {
      log.error(
        logFields(tenantId, candidate),
        'pdf-page-count-backfill: gespeichertes Objekt fehlt',
      );
      return 'unavailable';
    }
    log.warn(
      { ...logFields(tenantId, candidate), err: errorMessage(error) },
      'pdf-page-count-backfill: Objekt nicht lesbar, nächster Lauf versucht es erneut',
    );
    return 'failed';
  }
}

/** Seitenzahl bzw. `null` (nicht lesbar, Hashabweichung) oder ein Ausgang ohne Urteil. */
async function countCandidate(
  tenantId: string,
  candidate: Candidate,
): Promise<
  | { outcome: 'counted' | 'unreadable' | 'integrity'; pages: number | null }
  | 'unavailable'
  | 'failed'
> {
  const bytes = await readCandidateBytes(tenantId, candidate);
  if (bytes === 'failed' || bytes === 'unavailable') return bytes;
  if (bytes === 'integrity') return { outcome: 'integrity', pages: null };
  try {
    return { outcome: 'counted', pages: await zaehlePdfSeiten(bytes) };
  } catch (error) {
    if (!(error instanceof LesedienstFehler)) throw error;
    if (error.urteil) return { outcome: 'unreadable', pages: null };
    log.error(
      { ...logFields(tenantId, candidate), grund: error.grund },
      'pdf-page-count-backfill: Lesedienst ohne Ergebnis',
    );
    return 'failed';
  }
}

async function processCandidate(tenantId: string, candidate: Candidate): Promise<Outcome> {
  const result = await countCandidate(tenantId, candidate);
  if (typeof result === 'string') return result;
  try {
    return (await settleCandidate(tenantId, candidate, result.pages)) ? result.outcome : 'skipped';
  } catch (error) {
    // Z. B. inzwischen einem Ausweissatz zugeordnet (Trigger sperrt die
    // Version); der nächste Lauf wählt die Version dann nicht mehr aus.
    log.warn(
      { ...logFields(tenantId, candidate), err: errorMessage(error) },
      'pdf-page-count-backfill: Ergebnis nicht gespeichert',
    );
    return 'skipped';
  }
}

export interface PdfPageCountBackfillResult {
  /** Bearbeitete Kandidaten. */
  examined: number;
  counted: number;
  /** Vom Lesedienst als nicht lesbar beurteilt: als geprüft markiert. */
  unreadable: number;
  /** Objekt weicht von Länge/SHA-256 der Version ab: als geprüft markiert. */
  integrity: number;
  /** Objekt fehlt: bleibt offen und hält die übrigen nicht auf. */
  unavailable: number;
  /** Version zwischenzeitlich geändert, gezählt oder gesperrt: nichts gespeichert. */
  skipped: number;
  /** Speicher- oder Lesedienstfehler: bleibt für den nächsten Lauf offen. */
  failed: number;
  /** Nach dem Lauf weiterhin offene Kandidaten (alle Tenants). */
  backlog: number;
  /** Der Lauf endete am Zeitbudget oder wegen Herunterfahrens. */
  budgetExhausted: boolean;
  /** Der Lauf endete nach MAX_CONSECUTIVE_FAILURES Fehlern in Folge. */
  aborted: boolean;
}

type Totals = Pick<
  PdfPageCountBackfillResult,
  'examined' | 'counted' | 'unreadable' | 'integrity' | 'unavailable' | 'skipped' | 'failed'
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
      after = candidate.documentId;
    }
    // Ein nicht voller Stapel enthielt alle offenen Kandidaten dieses Tenants.
    if (batch.length < PDF_PAGE_COUNT_BATCH_SIZE) return 'done';
  }
}

/**
 * Ein Lauf über alle Tenants (geplanter Job) oder nur über `scope.tenantIds`
 * (gezielter Lauf, Tests). `run` sammelt Fehler einzelner Tenants; der Job
 * beendet den Lauf danach als fehlgeschlagen.
 */
export async function runPdfPageCountBackfill(
  budget: RunBudget = startRunBudget(),
  scope: { tenantIds?: readonly string[] } = {},
  run = new TenantRun('pdf-page-count-backfill'),
): Promise<PdfPageCountBackfillResult> {
  const totals: Totals = {
    examined: 0,
    counted: 0,
    unreadable: 0,
    integrity: 0,
    unavailable: 0,
    skipped: 0,
    failed: 0,
  };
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
  const result: PdfPageCountBackfillResult = {
    ...totals,
    backlog,
    budgetExhausted: progress.stop === 'budget',
    aborted: progress.stop === 'aborted',
  };
  const summary = { component: 'pdf-page-count-backfill', ...result };
  if (result.aborted) log.warn(summary, 'pdf-page-count-backfill finished');
  else log.info(summary, 'pdf-page-count-backfill finished');
  return result;
}

// Typ explizit: der Processor liest `closing` des eigenen Workers (P-17).
export const pdfPageCountBackfillWorker: Worker<Record<string, never>> = createWorker<
  Record<string, never>
>(
  JOB_QUEUES.pdfPageCountBackfill.name,
  async () => {
    const run = new TenantRun('pdf-page-count-backfill');
    const result = await runPdfPageCountBackfill(
      startRunBudget({ stop: () => isWorkerClosing(pdfPageCountBackfillWorker) }),
      {},
      run,
    );
    run.throwIfFailed();
    if (result.aborted) {
      throw new Error(
        `pdf-page-count-backfill: nach ${MAX_CONSECUTIVE_FAILURES} Speicher- oder Lesedienstfehlern ` +
          `in Folge abgebrochen, ${result.backlog} offen`,
      );
    }
    return result;
  },
  { connection, concurrency: 1 },
);
