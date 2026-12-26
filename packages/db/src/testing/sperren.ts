// =============================================================================
// Nachweis für DB-Suiten, dass ein Vorgang auf die Sperre einer Transaktion wartet.
//
// Eine feste Pause belegt das nicht: Auf einem langsamen Rechner ist der Vorgang
// nach der Pause noch gar nicht an der Sperre angekommen, und der Test bliebe auch
// ohne Sperre grün. Deshalb sagt hier PostgreSQL, wer auf wen wartet.
// =============================================================================

import { setTimeout as pause } from 'node:timers/promises';
import type { Prisma } from '@prisma/client';

type Verbindung = Pick<Prisma.TransactionClient, '$queryRaw'>;

/**
 * Enthält auch die Arbeit des Vorgangs bis zur Sperre. Liegt deshalb weit über dem Üblichen,
 * aber unter den Transaktionslimits der Halter (mindestens 10 s).
 */
const FRIST_MS = 8_000;

/** Prozessnummer der Datenbanksitzung, in der `tx` läuft. */
export async function sitzung(tx: Verbindung): Promise<number> {
  const [zeile] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
  return zeile!.pid;
}

/**
 * Kehrt zurück, sobald eine Sitzung auf eine Sperre von `halter` wartet. Scheitert, wenn
 * `vorgang` vorher endet (Ergebnis oder Fehler steht dann in `cause`) oder innerhalb der
 * Frist niemand wartet. `db` ist eine andere Verbindung als die beiden beteiligten.
 */
export async function wartetAufSperre(
  db: Verbindung,
  halter: number,
  vorgang: PromiseLike<unknown>,
): Promise<void> {
  let beendet: { cause: unknown } | undefined;
  const ende = (cause: unknown) => {
    beendet = { cause };
  };
  vorgang.then(ende, ende);
  const frist = performance.now() + FRIST_MS;
  for (;;) {
    // Vor der Abfrage: Nach Ablauf der Frist zählt noch ein frisches Ergebnis.
    const abgelaufen = performance.now() > frist;
    const [zeile] = await db.$queryRaw<Array<{ wartet: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM pg_stat_activity WHERE ${halter}::int = ANY (pg_blocking_pids(pid))
      ) AS wartet`;
    if (zeile!.wartet) return;
    if (beendet) {
      throw new Error('Der Vorgang endete, ohne auf die Sperre zu warten.', beendet);
    }
    if (abgelaufen) throw new Error('Der Vorgang wartet nicht auf die Sperre.');
    await pause(10);
  }
}
