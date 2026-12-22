// =============================================================================
// Läufe über alle Kanzleien: ein Fehler hält die übrigen nicht auf.
//
// Viele Jobs arbeiten in einem Lauf nacheinander alle Tenants (oder deren
// Datensätze) ab. Brach die Schleife beim ersten Fehler ab, blieben alle
// folgenden Kanzleien unbearbeitet, und jede Wiederholung stand wieder beim
// selben Tenant. Wurde der Fehler dagegen nur protokolliert, galt der Lauf als
// erfolgreich, und weder die BullMQ-Wiederholung noch die Ops-Ansicht griffen.
//
// TenantRun ist der eine Weg dafür:
//   1. Jeder Tenant (forEachTenant) bzw. jeder Datensatz (step) läuft für sich.
//      Ein Fehler wird mit Tenant-Bezug protokolliert und gemerkt.
//   2. Die übrigen laufen weiter.
//   3. throwIfFailed() beendet den Lauf am Ende als Fehler. Damit greift die
//      Wiederholung aus JOB_QUEUES, und „System → Jobs“ zeigt den Lauf als
//      fehlgeschlagen.
//
// Eine Wiederholung bearbeitet auch die gesunden Tenants erneut. Aufrufer
// müssen deshalb idempotent sein: Statuswechsel als CAS, Hinweise über die
// Deduplizierung von notify(), Mails über mail_outbox oder eine eigene Marke.
// =============================================================================

import type { Job } from 'bullmq';
import { log } from './logger';

/** Bezug eines Arbeitsschritts; weitere Felder (nur IDs) gehen ins Protokoll. */
export interface TenantRunScope {
  tenantId: string | null;
  [id: string]: unknown;
}

export type TenantRunStep<T> = { ok: true; value: T } | { ok: false; error: unknown };

interface TenantRunFailure {
  tenantId: string | null;
  error: unknown;
}

/** Höchstens so viele Einzelfehler stehen in der Meldung des Laufs. */
const MAX_DETAILS = 5;
const MAX_MESSAGE_LENGTH = 300;

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Letzter Versuch dieses Jobs: Scheitert er, folgt keine Wiederholung. Für
 * Meldungen, die je Lauf und nicht je Versuch gelten.
 */
export function isFinalAttempt(job: Pick<Job, 'attemptsMade' | 'opts'>): boolean {
  return (job.attemptsMade ?? 0) + 1 >= (job.opts?.attempts ?? 1);
}

function shorten(message: string): string {
  return message.length > MAX_MESSAGE_LENGTH ? `${message.slice(0, MAX_MESSAGE_LENGTH)}…` : message;
}

export class TenantRun {
  private readonly failures: TenantRunFailure[] = [];
  private tenants: number | null = null;

  constructor(private readonly job: string) {}

  /** Anzahl der bisher gemerkten Fehler. */
  get failed(): number {
    return this.failures.length;
  }

  /** Tenants mit mindestens einem gemerkten Fehler. */
  failedTenantIds(): string[] {
    return [...new Set(this.failures.flatMap(({ tenantId }) => (tenantId ? [tenantId] : [])))];
  }

  /** Protokolliert und merkt einen Fehler, den der Aufrufer selbst gefangen hat. */
  record(scope: TenantRunScope, error: unknown, message = 'Tenant fehlgeschlagen'): void {
    this.failures.push({ tenantId: scope.tenantId, error });
    log.error({ ...scope, err: errorMessage(error) }, `${this.job}: ${message}`);
  }

  /** Führt einen Arbeitsschritt aus; ein Fehler wird gemerkt statt geworfen. */
  async step<T>(
    scope: TenantRunScope,
    work: () => Promise<T>,
    message?: string,
  ): Promise<TenantRunStep<T>> {
    try {
      return { ok: true, value: await work() };
    } catch (error) {
      this.record(scope, error, message);
      return { ok: false, error };
    }
  }

  /** Bearbeitet alle Tenants nacheinander, jeden für sich. */
  async forEachTenant(
    tenantIds: readonly string[],
    work: (tenantId: string) => Promise<void>,
  ): Promise<void> {
    this.tenants = (this.tenants ?? 0) + tenantIds.length;
    for (const tenantId of tenantIds) await this.step({ tenantId }, () => work(tenantId));
  }

  /** Beendet den Lauf als Fehler, wenn mindestens ein Schritt gescheitert ist. */
  throwIfFailed(): void {
    const [first] = this.failures;
    if (!first) return;
    const count = this.failures.length;
    const failedTenants = this.failedTenantIds().length;
    const subject =
      this.tenants === null || failedTenants === 0
        ? `${count} ${count === 1 ? 'Eintrag' : 'Einträge'}`
        : `${failedTenants} von ${this.tenants} Tenants`;
    const details = this.failures
      .slice(0, MAX_DETAILS)
      .map(
        ({ tenantId, error }) => `${tenantId ?? 'ohne Tenant'}: ${shorten(errorMessage(error))}`,
      );
    if (count > MAX_DETAILS) details.push(`${count - MAX_DETAILS} weitere`);
    throw new Error(`${this.job}: ${subject} fehlgeschlagen (${details.join('; ')})`, {
      cause: first.error,
    });
  }
}
