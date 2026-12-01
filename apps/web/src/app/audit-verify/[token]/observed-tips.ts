import type {
  PersistedRecoveryCheckpoint,
  PersistedVerifyResult,
  VerificationResult,
} from '@taxtronik/evidence';
import { auditDisplayStatus } from '@/server/audit/status';

/**
 * AUDIT-VERIFY-ALERT-001: Liegt die jetzt geprüfte Spitze hinter einer zuvor
 * im Prüfergebnis festgehaltenen Spitze, wurde das Kettenende gekürzt.
 *
 * Gleiche Regel wie `detectTailTruncation` / `detectAnchorTailTruncation` im
 * Worker-Prüflauf (apps/worker/src/jobs/audit-verify-check.ts). Die Funktionen
 * sind dort nicht für die Web-App erreichbar, deshalb steht der Vergleich hier
 * ein zweites Mal. Wie im Worker entfällt er bei einem Hash-/Link-Bruch:
 * `lastAuditId` ist dann nur die letzte gute ID, und der Bruch macht das
 * Ergebnis ohnehin negativ.
 */
export function tipsBehindPersisted(
  persisted: PersistedVerifyResult | null,
  current: Pick<VerificationResult, 'firstBreak' | 'lastAuditId' | 'lastAnchorId'>,
): { audit: boolean; anchor: boolean } {
  if (!persisted || current.firstBreak) return { audit: false, anchor: false };
  return {
    audit: isBehind(persisted.lastAuditId, current.lastAuditId),
    anchor: isBehind(persisted.lastAnchorId, current.lastAnchorId),
  };
}

function isBehind(observed: string | null | undefined, current: bigint | null): boolean {
  if (!observed) return false;
  let observedId: bigint;
  try {
    observedId = BigInt(observed);
  } catch {
    // Nicht lesbarer Vergleichswert: kein Beleg für eine unverkürzte Spitze.
    return true;
  }
  return current === null || current < observedId;
}

const WORKER_STATUS_LABEL = {
  none: 'noch kein Ergebnis',
  ok: 'ohne Befund',
  amber: 'historischer Befund abgegrenzt',
  red: 'meldet Abweichung',
} as const;

export interface PublicVerifyVerdict {
  /** `unconfirmed`: Kette und Spitzen ohne Befund, aber der letzte Prüflauf schlug fehl. */
  state: 'intact' | 'deviation' | 'unconfirmed';
  tail: { label: string; warn: boolean };
  workerRun: { label: string; warn: boolean };
}

/**
 * AUDIT-VERIFY-ALERT-001: Gesamturteil der öffentlichen Prüfseite. „Intakt"
 * nur, wenn die nachgerechnete Kette ohne Befund ist, keine Spitze hinter dem
 * persistierten Prüfergebnis liegt und dieses keine Abweichung meldet
 * (Einordnung über `auditDisplayStatus`, wie in der Audit-Übersicht).
 */
export function publicVerifyVerdict(
  result: Pick<VerificationResult, 'ok' | 'firstBreak' | 'lastAuditId' | 'lastAnchorId'>,
  persisted: PersistedVerifyResult | null,
  checkpoint: PersistedRecoveryCheckpoint | null,
): PublicVerifyVerdict {
  const behind = tipsBehindPersisted(persisted, result);
  const shortened = [behind.audit && 'Audit-Kette', behind.anchor && 'Anchor-Kette'].filter(
    (chain): chain is string => Boolean(chain),
  );
  const workerStatus = auditDisplayStatus(persisted, checkpoint);
  const workerRunFailed = workerStatus === 'red' && Boolean(persisted?.error);
  const deviation =
    !result.ok || shortened.length > 0 || (workerStatus === 'red' && !workerRunFailed);
  return {
    state: deviation ? 'deviation' : workerRunFailed ? 'unconfirmed' : 'intact',
    tail: {
      label:
        shortened.length > 0
          ? `verkürzt (${shortened.join(', ')})`
          : persisted
            ? 'nicht verkürzt'
            : 'kein Vergleichswert',
      warn: shortened.length > 0,
    },
    workerRun: {
      label: workerRunFailed ? 'fehlgeschlagen' : WORKER_STATUS_LABEL[workerStatus],
      warn: workerStatus === 'red',
    },
  };
}
