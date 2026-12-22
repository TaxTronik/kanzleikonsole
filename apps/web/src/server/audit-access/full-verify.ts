// =============================================================================
// Vollprüfung der Audit-Kette für die öffentliche Prüfseite (/audit-verify).
//
// AUDIT-VERIFY-ALERT-001: Die Kette wird bei jedem Abruf ab Genesis nachgerechnet,
// ohne gespeicherten Prüfstand. Rolling-Anker entstehen laufend und werden nie
// gelöscht; die Prüfung läuft deshalb in Abschnitten mit je einer eigenen kurzen
// Transaktion (verifyChainStepwise) statt in einer einzigen, deren Zeitlimit
// irgendwann nicht mehr reicht.
//
// Bei großen Ketten dauert das Minuten. Gleichzeitige Aufrufe derselben Kanzlei
// teilen sich deshalb einen laufenden Durchgang. Next rendert nach einem
// Verbindungsabbruch weiter; wer die Seite neu lädt, setzt am laufenden
// Durchgang an. Ein abgeschlossenes Ergebnis wird nicht wiederverwendet.
// =============================================================================

import { withSystemContext } from '@taxtronik/db';
import { readTenantSettingValue } from '@taxtronik/db/tenant-settings';
import {
  AUDIT_RECOVERY_CHECKPOINT_SETTING_KEY,
  AUDIT_VERIFY_RESULT_SETTING_KEY,
  verifyChainStepwise,
  type FullVerifyProgress,
  type PersistedRecoveryCheckpoint,
  type PersistedVerifyResult,
  type VerificationResult,
} from '@taxtronik/evidence';
import { evidenceService } from '@/server/container';

export interface FullVerifyOutcome {
  result: VerificationResult;
  /** Letztes Ergebnis des Worker-Prüflaufs, gelesen VOR dem Nachrechnen. */
  persisted: PersistedVerifyResult | null;
  checkpoint: PersistedRecoveryCheckpoint | null;
  verifiedAt: Date;
}

/** Ein so lange nicht weitergeführter Durchgang ist verlassen; es beginnt ein neuer. */
const ABANDONED_AFTER_MS = 30_000;

async function* verifySteps(
  tenantId: string,
): AsyncGenerator<FullVerifyProgress, FullVerifyOutcome, void> {
  // AUDIT-VERIFY-ALERT-001: Eine in sich schlüssige, aber am Ende gekürzte Kette
  // besteht die Nachrechnung. Deshalb zuerst das vom Worker-Prüflauf persistierte
  // Ergebnis lesen (zuvor beobachtete Spitzen, gemeldete Abweichungen) und erst
  // danach die Kette nachrechnen: So ist die Kette nie älter als der Vergleichswert.
  const stored = await withSystemContext(tenantId, async (tx) => ({
    persisted: ((await readTenantSettingValue(tx, tenantId, AUDIT_VERIFY_RESULT_SETTING_KEY)) ??
      null) as PersistedVerifyResult | null,
    checkpoint: ((await readTenantSettingValue(
      tx,
      tenantId,
      AUDIT_RECOVERY_CHECKPOINT_SETTING_KEY,
    )) ?? null) as PersistedRecoveryCheckpoint | null,
  }));
  const result = yield* verifyChainStepwise(
    evidenceService,
    (work) => withSystemContext(tenantId, work),
    tenantId,
  );
  return { ...stored, result, verifiedAt: new Date() };
}

export class FullVerifyRun {
  progress: FullVerifyProgress = { checked: 0, anchorsChecked: 0 };
  private outcome: FullVerifyOutcome | null = null;
  private failure: { error: unknown } | null = null;
  private pending: Promise<void> | null = null;
  private lastActiveAt = Date.now();
  private readonly steps: ReturnType<typeof verifySteps>;

  constructor(tenantId: string) {
    this.steps = verifySteps(tenantId);
  }

  /** Kann ein weiterer Aufruf auf diesen Durchgang warten? */
  get joinable(): boolean {
    if (this.outcome || this.failure) return false;
    return this.pending !== null || Date.now() - this.lastActiveAt < ABANDONED_AFTER_MS;
  }

  /** Prüft weiter bis zum Ergebnis oder, nach Ablauf von `budgetMs`, bis `null`. */
  async advance(budgetMs: number): Promise<FullVerifyOutcome | null> {
    const deadline = Date.now() + budgetMs;
    while (!this.outcome) {
      // Ein gescheiterter Generator liefert nur noch „fertig“ ohne Ergebnis. Wer
      // erst nach dem Fehler eines anderen Aufrufs weiterprüft, erhält denselben.
      if (this.failure) throw this.failure.error;
      // Gleichzeitige Aufrufe warten auf denselben Abschnitt.
      this.pending ??= this.step().finally(() => {
        this.pending = null;
        this.lastActiveAt = Date.now();
      });
      await this.pending;
      if (Date.now() >= deadline) break;
    }
    return this.outcome;
  }

  private async step(): Promise<void> {
    try {
      const next = await this.steps.next();
      if (next.done) this.outcome = next.value;
      else this.progress = next.value;
    } catch (error) {
      this.failure = { error };
      throw error;
    }
  }
}

const runs = new Map<string, FullVerifyRun>();

/** Laufender Durchgang der Kanzlei oder ein neuer ab Genesis. */
export function fullVerifyRunFor(tenantId: string): FullVerifyRun {
  for (const [id, run] of runs) if (!run.joinable) runs.delete(id);
  let run = runs.get(tenantId);
  if (!run) {
    run = new FullVerifyRun(tenantId);
    runs.set(tenantId, run);
  }
  return run;
}
