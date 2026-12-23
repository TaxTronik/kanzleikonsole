// =============================================================================
// invoice-overdue-check-Worker
//
// Findet alle SENT-Rechnungen, deren Fälligkeit überschritten ist, setzt
// status=OVERDUE und benachrichtigt den Ersteller (createdByStaff), solange er
// aktiv und für den Mandanten berechtigt ist; sonst die aktiven, berechtigten
// ADMIN/PARTNER des Tenants (INV-DUE-OVERDUE-001, Produktentscheidung A6).
//
// Ist das Rechnungsmodul der Kanzlei abgeschaltet (invoiceMode OFF), läuft der
// Statuswechsel samt Audit weiter; der Hinweis entfällt.
// =============================================================================

import { createWorker } from '../worker-factory';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { withSystemContext } from '@taxtronik/db';
import { Prisma } from '@taxtronik/db/prisma-client';
import { isModeTenantModuleEnabled } from '@taxtronik/db/tenant-modules';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import { connection, type ChecksJob } from '../queues';
import { log } from '../logger';
import { prismaOwner } from '../prisma-owner';
import { notify } from '../notify';
import { resolveClientWarningRecipientsTx } from '../notification-recipients';
import { berlinTodayUtcMidnight, wholeDaysBetween } from '../date-util';
import { TenantRun } from '../tenant-run';

// RF-8: record() braucht nur den Tx — gleiches Muster wie risk-analyse-llm.ts.
const evidence = new EvidenceService(new LocalTimestampAdapter());

const euro = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

// `dueDate` ist `@db.Date` (UTC-Mitternacht). Eine Zahlung AM Fälligkeitstag
// ist rechtzeitig (§ 271, § 188 Abs. 1 BGB) — überfällig erst ab dem Folgetag,
// also `dueDate < berlinTodayUtcMidnight()`. Helfer liegt geteilt in date-util.

interface OverdueInvoice {
  id: string;
  number: string;
  clientId: string;
  createdByStaff: string;
  dueDate: Date;
  totalAmount: { toString(): string };
  client: { name: string };
}

const UNCHANGED = { updated: 0, notified: 0 };

/** Statuswechsel, Audit und Hinweis einer Rechnung in einer Tenant-Transaktion. */
async function markOverdue(
  tenantId: string,
  inv: OverdueInvoice,
  todayMidnight: Date,
  moduleEnabled: boolean,
): Promise<{ updated: number; notified: number }> {
  // U-1: Status-Update + Notification in einer Tenant-Context-Transaktion.
  // Vorher: lose Sequenz auf prismaOwner ohne TX → Race + kein RLS-/Audit-
  // Context.
  // daysOverdue aus dem Abstand zweier UTC-Mitternachte (exakte
  // Tagesvielfache) → am ersten Folgetag genau „1 Tag überfällig".
  const daysOverdue = wholeDaysBetween(inv.dueDate, todayMidnight);
  return withSystemContext(tenantId, async (tx) => {
    // Status-Recheck IN der Tx: zwischen findMany und hier kann die
    // Rechnung bezahlt/storniert worden sein. SENT→OVERDUE nur, solange
    // noch SENT — sonst würfe der iter85-Trigger restrict_violation
    // (z. B. PAID→OVERDUE).
    const res = await tx.invoice.updateMany({
      where: { id: inv.id, status: 'SENT' },
      data: { status: 'OVERDUE' },
    });
    if (res.count === 0) return UNCHANGED;
    // RF-8: System-Statuswechsel in die Audit-Chain — derselbe TX wie
    // das Update (vorher fehlte der evidence.record komplett).
    await evidence.record(tx, {
      tenantId,
      actorType: 'SYSTEM',
      actorId: null,
      action: 'invoice.overdue',
      resourceType: 'invoice',
      resourceId: inv.id,
      before: { status: 'SENT' },
      after: { status: 'OVERDUE', daysOverdue },
    });
    // Abgeschaltetes Rechnungsmodul: Der Status bleibt richtig, ein Hinweis
    // führte auf eine gesperrte Seite.
    if (!moduleEnabled) return { updated: 1, notified: 0 };
    // INV-DUE-OVERDUE-001 (A6): der Ersteller nur, solange er aktiv und für
    // den Mandanten berechtigt ist; sonst die aktiven, berechtigten
    // ADMIN/PARTNER — derselbe Empfängerfilter wie GwG- und
    // Vollmachtswarnungen (ACCESS-NOTIFICATION-RECIPIENT-001), im selben Tx.
    const recipients = await resolveClientWarningRecipientsTx(tx, {
      tenantId,
      clientId: inv.clientId,
      staffIds: [inv.createdByStaff],
    });
    if (recipients.length === 0) {
      log.warn({ tenantId, invoiceId: inv.id }, 'invoice-overdue: no active recipient');
    }
    // R-11: gemeinsamer Upsert mit Sperre und Sanitizer (Mandantenname im
    // Text); je Empfänger wird eine offene Meldung aktualisiert statt dupliziert.
    const title = `Rechnung ${inv.number} überfällig (${daysOverdue} Tag${daysOverdue === 1 ? '' : 'e'})`;
    const body = `Mandant: ${inv.client.name} · Brutto: ${euro.format(Number(inv.totalAmount.toString()))}`;
    const result = await notify(
      tx,
      recipients.map((staffId) => ({
        tenantId,
        staffId,
        kind: 'INVOICE_OVERDUE' as const,
        title,
        body,
        href: `/staff/invoices/${inv.id}`,
        resourceType: 'invoice',
        resourceId: inv.id,
      })),
    );
    return { updated: 1, notified: result.created };
  });
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export const invoiceOverdueWorker = createWorker<ChecksJob>(
  JOB_QUEUES.invoiceOverdue.name,
  async (job) => {
    // S-01: Die mandantenübergreifende Tenant-Liste (nur IDs) liest der Owner-Client.
    const tenantIds = job.data.tenantId
      ? [job.data.tenantId]
      : (await prismaOwner.tenant.findMany({ select: { id: true } })).map((t) => t.id);

    let updated = 0;
    let notified = 0;
    // Eine Rechnung oder Kanzlei hält die übrigen nicht auf; der Lauf scheitert danach.
    const run = new TenantRun('invoice-overdue-check');

    await run.forEachTenant(tenantIds, async (tenantId) => {
      const now = new Date();
      // Überfällig erst ab dem Tag NACH der Fälligkeit (Zahlung am
      // Fälligkeitstag ist rechtzeitig, § 271 BGB).
      const todayMidnight = berlinTodayUtcMidnight(now);
      // S-01: Kandidaten über die App-Rolle im SYSTEM-Kontext des Tenants (RLS).
      const { overdue, moduleEnabled } = await withSystemContext(tenantId, async (tx) => ({
        overdue: await tx.invoice.findMany({
          where: {
            tenantId,
            status: 'SENT',
            dueDate: { lt: todayMidnight },
            // Stornorechnungen (Gutschriften, negative Beträge) sind keine offene
            // Forderung — nicht als „überfällig" markieren.
            stornoOfId: null,
          },
          include: { client: { select: { name: true } } },
        }),
        moduleEnabled: await isModeTenantModuleEnabled(tx, tenantId, 'invoices'),
      }));

      for (const inv of overdue) {
        const work = async () => {
          try {
            return await markOverdue(tenantId, inv, todayMidnight, moduleEnabled);
          } catch (err) {
            // Idempotenz-Index hat parallelen Insert bereits zugelassen.
            if (isUniqueViolation(err)) return UNCHANGED;
            throw err;
          }
        };
        const result = await run.step(
          { tenantId, invoiceId: inv.id },
          work,
          'Rechnung fehlgeschlagen',
        );
        if (!result.ok) continue;
        updated += result.value.updated;
        notified += result.value.notified;
      }
    });

    log.info({ updated, notified }, 'invoice-overdue: done');
    run.throwIfFailed();
    return { updated, notified };
  },
  { connection, concurrency: 1 },
);
