// =============================================================================
// evidence-seal-Worker
//
// Versiegelt den Tages-Spitzen-Hash mit RFC-3161 (oder Self-Timestamp im MVP).
// Wird täglich vom Repeat-Scheduler getriggert (siehe scheduler.ts).
//
// Ein Fehler (z. B. TSA nicht erreichbar) beendet nur die offenen Tage dieses
// Tenants; die übrigen werden versiegelt. Der Job endet danach als Fehler
// (TenantRun), damit BullMQ ihn wiederholt. sealDay ist idempotent.
//
// S-01: Offene Tage und Siegel liest und schreibt der Job je Tenant über die
// App-Rolle im SYSTEM-Kontext des Tenants (systemContextClient: jede Abfrage
// eine eigene kurze Transaktion, wie zuvor die Auto-Commit-Abfragen des
// Owner-Clients; der TSA-Aufruf liegt weiterhin außerhalb jeder Transaktion).
// Die App-Rolle darf audit_seal lesen und anlegen, nicht ändern.
// =============================================================================

import { createWorker } from '../worker-factory';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { prismaOwner } from '../prisma-owner';
import { EvidenceService } from '@taxtronik/evidence';
import { connection, type EvidenceSealJob } from '../queues';
import { startOfUtcDay } from '../date-util';
import { log } from '../logger';
import { timestampPortFor } from '../tsa-port';
import { systemContextClient, type SystemContextClient } from '../tenant-context';
import { TenantRun } from '../tenant-run';

const DAY_MS = 24 * 60 * 60 * 1000;
// RF-2: harte Obergrenze pro Lauf — schützt vor Endlosschleifen bei kaputten
// Daten (z. B. occurred_at weit in der Vergangenheit). Der Rest des Backlogs
// wird von den Folgeläufen abgearbeitet (sealDay ist idempotent).
const MAX_BACKFILL_DAYS = 366;

/**
 * RF-2: Alle noch unversiegelten Tage eines Tenants bis einschließlich gestern
 * (UTC). Vorher versiegelte der Job stur „jetzt − 24 h" — fiel ein Lauf aus
 * (Worker down, TSA down), blieb der Tag dauerhaft unversiegelt. Startpunkt:
 * Tag nach dem letzten Seal, sonst der älteste audit_log-Tag.
 */
async function pendingSealDays(db: SystemContextClient, tenantId: string): Promise<Date[]> {
  const yesterday = startOfUtcDay(new Date(Date.now() - DAY_MS));

  // seal_date als Text lesen — date-Spalten würden je nach Treiber-TZ sonst
  // auf den Vortag kippen (gleiche Vorsicht wie RF-6 in sealDay). Nur Tage bis
  // gestern: Ein vorausdatiertes Siegel (verify meldet es) darf die Versiegelung
  // der Tage davor nicht anhalten.
  const lastSeal = await db.$queryRaw<Array<{ max: string | null }>>`
    SELECT max(seal_date)::text AS max FROM audit_seal
    WHERE tenant_id = ${tenantId}::uuid
      AND seal_date <= ${yesterday.toISOString().slice(0, 10)}::date
  `;
  // Startpunkt: ältestes Audit-Event NACH dem letzten Seal-Tag. Tage ganz ohne
  // Events brauchen keinen Seal — so iteriert ein ruhiger Tenant nicht jeden
  // Tag erneut über einen langen leeren Zeitraum.
  const afterLastSeal = lastSeal[0]?.max
    ? new Date(new Date(`${lastSeal[0].max}T00:00:00.000Z`).getTime() + DAY_MS)
    : undefined;
  const oldest = await db.auditLog.aggregate({
    _min: { occurredAt: true },
    where: { tenantId, ...(afterLastSeal ? { occurredAt: { gte: afterLastSeal } } : {}) },
  });
  if (!oldest._min.occurredAt) return []; // nichts Unversiegeltes
  const start = startOfUtcDay(oldest._min.occurredAt);

  const days: Date[] = [];
  for (let t = start.getTime(); t <= yesterday.getTime(); t += DAY_MS) {
    if (days.length >= MAX_BACKFILL_DAYS) {
      log.warn(
        { tenantId, start: start.toISOString().slice(0, 10), capped: MAX_BACKFILL_DAYS },
        'evidence-seal: Backfill-Obergrenze erreicht — Rest folgt bei den nächsten Läufen',
      );
      break;
    }
    days.push(new Date(t));
  }
  return days;
}

export const evidenceSealWorker = createWorker<EvidenceSealJob>(
  JOB_QUEUES.evidenceSeal.name,
  async (job) => {
    let tenantIds: string[];
    if (job.data.tenantId) {
      tenantIds = [job.data.tenantId];
    } else {
      // S-01: Die mandantenübergreifende Tenant-Liste (nur IDs) liest der Owner-Client.
      const tenants = await prismaOwner.tenant.findMany({ select: { id: true } });
      tenantIds = tenants.map((t) => t.id);
    }

    const results: Array<{ tenantId: string; sealed: boolean; reason?: string }> = [];

    const run = new TenantRun('evidence-seal');
    await run.forEachTenant(tenantIds, async (tenantId) => {
      const db = systemContextClient(tenantId);
      // RF-2: Manual-Trigger mit explizitem Datum versiegelt genau diesen
      // Tag; der Scheduler-Lauf füllt alle verpassten Tage bis gestern auf.
      const days = job.data.sealDate
        ? [new Date(job.data.sealDate)]
        : await pendingSealDays(db, tenantId);
      if (days.length === 0) return;

      const port = await timestampPortFor(tenantId, 'stamp');
      const service = new EvidenceService(port);
      // In Reihenfolge und nur bis zum ersten Fehler: Der nächste Lauf beginnt
      // nach dem letzten Siegel und fände einen übersprungenen Tag nicht mehr.
      for (const sealDate of days) {
        // RF-4: bewusst KEINE Transaktion mehr um sealDay — der TSA-HTTP-Call
        // (bis 10 s) riss das interaktive 5-s-Prisma-TX-Timeout (P2028).
        // Idempotenz/Race-Sicherheit liegt jetzt in sealDay selbst.
        const r = await service.sealDay(db, tenantId, sealDate);
        results.push({ tenantId, ...r });
        log.info(
          { tenantId, sealDate: sealDate.toISOString().slice(0, 10), ...r },
          'evidence-seal: tenant',
        );
      }
    });
    run.throwIfFailed();
    return { sealed: results };
  },
  { connection, concurrency: 1 },
);
