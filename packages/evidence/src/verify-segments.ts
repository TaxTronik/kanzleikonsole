// =============================================================================
// Checkpointfreie Vollprüfung in Abschnitten (Prüfseite, Restore-Drill).
//
// verifyChain rechnet die Kette ab Genesis in EINEM Aufruf nach und prüft dabei
// jeden RFC-3161-Anker (gemessen 10 bis 40 ms je Token). Anker entstehen laufend
// und werden nie gelöscht; innerhalb einer Transaktion mit festem Zeitlimit
// scheitert dieser Aufruf deshalb, sobald genug Anker vorhanden sind (P2028).
//
// Hier läuft dieselbe Prüfung ab Genesis in Abschnitten (verifyChainSegment) mit
// je einer eigenen, kurzen Transaktion. Es gibt keinen gespeicherten Prüfstand:
// Jeder Lauf hasht jede Zeile und prüft jedes Siegel und jeden Anker erneut. Das
// Ergebnis entspricht Feld für Feld dem von verifyChain.
//
// Prüfumfang ist der beim Start festgehaltene Stand (höchste Audit-, Siegel- und
// Anker-ID aus einer Abfrage). Später geschriebene Einträge gehören nicht mehr
// zum Lauf; verschwindet die festgehaltene Spitze während des Laufs, ist das ein
// Befund.
// =============================================================================

import {
  applyUnanchoredAgePolicy,
  createVerificationResult,
  genesisCursor,
  mergeLateTimestamps,
  type ChainCursor,
  type EvidenceService,
  type SegmentBounds,
  type SegmentLimits,
  type SegmentSealBreak,
  type VerificationResult,
  type VerifyChainOptions,
} from './service';
import {
  applyChainBreak,
  copyCursorCounts,
  fillUnanchoredSummary,
  loadBoundsSnapshot,
  type BoundsSnapshot,
  type VerifyTxRunner,
} from './verify-checkpoint';

/**
 * Abschnittsgröße der Vollprüfung. Höchstens etwa 75 Token brauchen 1 bis 3 s;
 * damit bleibt auch auf langsameren Rechnern Abstand zum 15-s-Limit von
 * withSystemContext.
 */
export const FULL_VERIFY_SEGMENT_LIMITS: SegmentLimits = {
  maxRows: 5_000,
  maxAnchors: 50,
  maxSeals: 25,
};

export interface SegmentedVerifyOptions extends VerifyChainOptions {
  segmentLimits?: SegmentLimits;
}

/** Zwischenstand nach einem Abschnitt. */
export interface FullVerifyProgress {
  /** Geprüfte Audit-Einträge ab Genesis. */
  checked: number;
  /** Geprüfte Rolling-Anker ab Genesis. */
  anchorsChecked: number;
}

/** Vollprüfung ab Genesis bis zum Ergebnis; jeder Abschnitt über `runTx`. */
export async function verifyChainInSegments(
  service: EvidenceService,
  runTx: VerifyTxRunner,
  tenantId: string,
  opts: SegmentedVerifyOptions = {},
): Promise<VerificationResult> {
  const steps = verifyChainStepwise(service, runTx, tenantId, opts);
  for (;;) {
    const step = await steps.next();
    if (step.done) return step.value;
  }
}

/**
 * Wie verifyChainInSegments, meldet aber nach jedem Abschnitt den Zwischenstand.
 * Der nächste Abschnitt beginnt erst mit dem nächsten Abruf; dazwischen ist
 * keine Transaktion offen.
 */
export async function* verifyChainStepwise(
  service: EvidenceService,
  runTx: VerifyTxRunner,
  tenantId: string,
  opts: SegmentedVerifyOptions = {},
): AsyncGenerator<FullVerifyProgress, VerificationResult, void> {
  const limits = opts.segmentLimits ?? FULL_VERIFY_SEGMENT_LIMITS;
  const result = createVerificationResult(service.tsaMode, opts);
  const snapshot = await runTx((tx) => loadBoundsSnapshot(tx, tenantId));
  result.lastAnchorId = snapshot.lastAnchorId;
  result.lastAnchoredAuditId = snapshot.lastAnchorTopAuditId;
  const bounds: SegmentBounds = {
    maxAuditId: snapshot.maxAuditId,
    maxSealId: snapshot.maxSealId,
    maxAnchorId: snapshot.lastAnchorId ?? BigInt(0),
  };

  let cursor = genesisCursor(tenantId);
  const sealBreaks: SegmentSealBreak[] = [];
  for (;;) {
    const start = cursor;
    const outcome = await runTx((tx) =>
      service.verifyChainSegment(tx, tenantId, start, bounds, limits),
    );
    cursor = outcome.cursor;
    if (outcome.firstBreak) {
      applyChainBreak(result, outcome);
      break;
    }
    sealBreaks.push(...outcome.sealBreaks);
    result.anchorBreaks.push(...outcome.anchorBreaks);
    const late = mergeLateTimestamps(result.lateTimestamps, outcome.lateTimestamps);
    if (late) result.lateTimestamps = late;
    if (outcome.complete) {
      copyCursorCounts(result, cursor);
      // Siegel jenseits des Kettenendes zählen wie bei verifyChain als geprüft.
      result.sealsChecked += outcome.danglingSeals.length;
      result.sealBreaks = [...sealBreaks, ...outcome.danglingSeals]
        .sort((a, b) => a.sealDate.getTime() - b.sealDate.getTime())
        .map(({ sealDate, reason }) => ({ sealDate, reason }));
      const vanished = vanishedTip(cursor, snapshot);
      if (vanished) result.policyBreaks.push(vanished);
      break;
    }
    yield { checked: cursor.auditCount, anchorsChecked: cursor.anchorsChecked };
  }

  await runTx((tx) => fillUnanchoredSummary(tx, tenantId, result));
  if (!result.firstBreak) applyUnanchoredAgePolicy(result, opts.maxUnanchoredAgeMs);
  result.ok =
    !result.firstBreak &&
    result.sealBreaks.length === 0 &&
    result.anchorBreaks.length === 0 &&
    result.policyBreaks.length === 0;
  return result;
}

/** Die beim Start festgehaltene Spitze muss am Ende erreicht sein. */
function vanishedTip(cursor: ChainCursor, snapshot: BoundsSnapshot): string | null {
  const maxAnchorId = snapshot.lastAnchorId ?? BigInt(0);
  if (cursor.auditId === snapshot.maxAuditId && cursor.anchorId === maxAnchorId) return null;
  return (
    'Kettenende während der Prüfung verändert: erreicht Audit-ID ' +
    `${cursor.auditId} und Anker ${cursor.anchorId}, beim Start festgehalten Audit-ID ` +
    `${snapshot.maxAuditId} und Anker ${maxAnchorId} (Manipulationsverdacht).`
  );
}
