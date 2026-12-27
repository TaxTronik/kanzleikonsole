import type { MonthlyOutcome } from '@taxone/core';
import { MAX_RUN_IDS } from '@taxone/core/client';
import type { ActionResult } from './actions';

/** Wie weit ein Lauf ist: so viele von so vielen sind durch. */
export interface BlockProgress {
  passed: number;
  of: number;
}

export interface BlockRun {
  /** Alle Ergebnisse der gelungenen Aufrufe zusammen. */
  outcome: MonthlyOutcome;
  /** So viele standen an, mit denen, zu denen es nicht mehr kam. */
  of: number;
  /** Warum der Lauf vorzeitig endete; `null`, wenn er durch ist. */
  error: string | null;
  /** Der letzte Aufruf blieb ohne Antwort: Dann die Seite nicht neu laden (`refreshAfterAnswer`). */
  lost: boolean;
  /** Beim letzten Aufruf war die Anmeldung abgelaufen: Auch dann nicht neu laden. */
  signedOut?: true;
}

/**
 * Was der Lauf nach einer abgerissenen Verbindung sagt. Ein zweiter Versuch
 * schadet nicht: Der Fachkern erkennt, was schon erledigt ist (TX1-MON-001).
 */
export const RUN_LOST =
  'Die Verbindung ist abgebrochen. Bitte versuchen Sie es noch einmal. Was schon erledigt ist, geschieht nicht doppelt. Klappt es wieder nicht, laden Sie die Seite neu.';

/** Ein Aufruf brachte nichts voran: Ohne Halt liefe der Lauf endlos. */
const STALLED = 'Der Lauf kommt nicht weiter. Bitte laden Sie die Seite neu.';

/**
 * Führt einen Lauf des Monatslaufs in Blöcken aus (FP-A8-01): Der Fachkern
 * erledigt je Aufruf nur einen Teil und nennt in `remaining`, was noch ansteht.
 * Scheitert ein Aufruf, endet der Lauf dort; was bis dahin gelang, bleibt im
 * Ergebnis. `ids` fehlt beim Vorbereiten: Dann bestimmt der Fachkern, was ansteht.
 * Mehr als `MAX_RUN_IDS` Kennungen nimmt ein Aufruf nicht; der Rest wartet hier.
 */
export async function runInBlocks(
  ids: readonly string[] | undefined,
  call: (ids: string[] | undefined) => Promise<ActionResult<MonthlyOutcome>>,
  onProgress: (progress: BlockProgress) => void,
): Promise<BlockRun> {
  const outcome: MonthlyOutcome = { results: [], done: 0 };
  let open = ids?.slice(0, MAX_RUN_IDS);
  let waiting = ids?.slice(MAX_RUN_IDS) ?? [];
  let passed = 0;
  let left = ids?.length ?? 0;
  if (ids) onProgress({ passed, of: left });
  for (;;) {
    const result = await call(open);
    if (!result.ok) {
      const lost = result.lost === true;
      const error = lost ? RUN_LOST : result.error;
      return { outcome, of: passed + left, error, lost, signedOut: result.signedOut };
    }
    const { data } = result;
    outcome.results.push(...data.results);
    outcome.done += data.done;
    const rest = data.remaining ?? [];
    const before = left;
    left = rest.length + waiting.length;
    passed += ids || before > 0 ? before - left : data.results.length;
    // `halted`: Nach einem Fehler schickt der Fachkern nichts mehr; das gilt auch für die Wartenden.
    if (left === 0 || data.halted) {
      return { outcome, of: passed + left, error: null, lost: false };
    }
    if (before > 0 && left >= before) {
      return { outcome, of: passed + left, error: STALLED, lost: false };
    }
    onProgress({ passed, of: passed + left });
    open = [...rest, ...waiting].slice(0, MAX_RUN_IDS);
    waiting = [...rest, ...waiting].slice(MAX_RUN_IDS);
  }
}
