import { Prisma } from '@prisma/client';
import { berlinYmd } from '@/lib/fmt';
import { clientAccessFilter, type ClientAccessWhere } from '@/server/auth/client-access-filter';
import { ueberfaelligVor } from '@/server/requests/ueberfaellig';

const TOP_CLIENTS = 5;
const TOP_CLIENTS_BATCH = 50;

/**
 * Fachkatalog: ACCESS-CLIENT-MODE-001
 * Top-Mandanten nach abrechenbaren Stunden — nur Mandanten, die der Aufrufer
 * sehen darf (vertraulich-Flag / RESTRICTED; Admin/Partner: Regel `{}`).
 * `time_entry` hat keine Prisma-Relation zum Mandanten, das Raw-SQL kann die
 * Sichtbarkeitsregel daher nicht als Relationsfilter tragen (vgl. time/access.ts).
 * Es liefert nur IDs und Minuten in fester Reihenfolge; Namen kommen
 * ausschließlich aus der zugriffsgefilterten Mandantenabfrage. Gesperrte
 * Mandanten entfallen, die Liste wird stapelweise aus den nächsten Rängen
 * aufgefüllt.
 */
async function loadTopClientsByHours(
  tx: Prisma.TransactionClient,
  since: Date,
  clientAccess: ClientAccessWhere,
): Promise<Array<{ client_id: string; name: string; minutes: number }>> {
  const top: Array<{ client_id: string; name: string; minutes: number }> = [];
  for (let offset = 0; top.length < TOP_CLIENTS; offset += TOP_CLIENTS_BATCH) {
    const rows = await tx.$queryRaw<Array<{ client_id: string; minutes: number }>>`
      SELECT
        c.id::text AS client_id,
        COALESCE(SUM(EXTRACT(EPOCH FROM (COALESCE(t.ended_at, NOW()) - t.started_at))/60), 0)::int AS minutes
      FROM client c
      JOIN time_entry t ON t.client_id = c.id
      WHERE c.tenant_id = app.current_tenant_id()
        AND t.started_at >= ${since}
        AND t.billable
      GROUP BY c.id
      ORDER BY minutes DESC, c.id
      LIMIT ${TOP_CLIENTS_BATCH}::int OFFSET ${offset}::int
    `;
    if (rows.length === 0) break;
    const visible = await tx.client.findMany({
      where: { AND: [{ id: { in: rows.map((r) => r.client_id) } }, clientAccess] },
      select: { id: true, name: true },
    });
    const names = new Map(visible.map((c) => [c.id, c.name]));
    for (const row of rows) {
      const name = names.get(row.client_id);
      if (name !== undefined) top.push({ ...row, name });
    }
    if (rows.length < TOP_CLIENTS_BATCH) break;
  }
  return top.slice(0, TOP_CLIENTS);
}

/**
 * Laufendes Kalenderjahr der Kanzlei als Grenzen für die reine Datumsspalte
 * `issue_date` (UTC-Mitternacht). `new Date(jahr, 0, 1)` läge bei Berliner
 * Prozesszeit noch auf dem 31. Dezember.
 */
function laufendesJahr(now: Date): { von: Date; vor: Date } {
  const jahr = Number(berlinYmd(now).slice(0, 4));
  return { von: new Date(Date.UTC(jahr, 0, 1)), vor: new Date(Date.UTC(jahr + 1, 0, 1)) };
}

async function loadBillingReports(
  tx: Prisma.TransactionClient,
  jahr: { von: Date; vor: Date },
  ninetyDaysAgo: Date,
) {
  const [invoiceStatusSums, invoicesYTD, paidInvoicesAvgPaymentDays, topClientsByRevenue] =
    await Promise.all([
      tx.invoice.groupBy({
        by: ['status'],
        // Korrekturbelege sind keine Forderung und minderten sonst die offenen
        // Beträge (INV-STORNO-REFERENCE-001).
        where: { stornoOfId: null },
        _sum: { totalAmount: true },
        _count: { _all: true },
      }),
      tx.invoice.aggregate({
        // Nur ausgestellte Rechnungen: Entwürfe sind noch kein Umsatz.
        // Storno-Belege (negierte Beträge, stornoOfId gesetzt) NICHT mitzählen:
        // das stornierte Original ist über status=CANCELLED bereits ausgeschlossen;
        // der negative Storno würde den Umsatz sonst ein zweites Mal mindern.
        where: {
          issueDate: { gte: jahr.von, lt: jahr.vor },
          status: { notIn: ['DRAFT', 'CANCELLED'] },
          stornoOfId: null,
        },
        _sum: { totalAmount: true, netAmount: true },
        _count: { _all: true },
      }),
      tx.$queryRaw<Array<{ avg_days: number | null }>>`
        SELECT AVG(EXTRACT(EPOCH FROM (paid_at - issue_date::timestamp)) / 86400)::float AS avg_days
        FROM invoice
        WHERE tenant_id = app.current_tenant_id()
          AND status = 'PAID'
          AND storno_of_id IS NULL
          AND paid_at IS NOT NULL
          AND issue_date >= ${ninetyDaysAgo}
      `,
      tx.$queryRaw<Array<{ client_id: string; name: string; revenue: number }>>`
        SELECT
          c.id::text AS client_id,
          c.name,
          SUM(i.net_amount)::float AS revenue
        FROM client c
        JOIN invoice i ON i.client_id = c.id
        WHERE c.tenant_id = app.current_tenant_id()
          AND i.issue_date >= ${jahr.von.toISOString().slice(0, 10)}::date
          AND i.issue_date < ${jahr.vor.toISOString().slice(0, 10)}::date
          AND i.status NOT IN ('DRAFT', 'CANCELLED')
          AND i.storno_of_id IS NULL
        GROUP BY c.id, c.name
        ORDER BY revenue DESC
        LIMIT 5
      `,
    ]);

  return {
    invoiceStatusSums,
    invoicesYTD,
    paidInvoicesAvgPaymentDays: paidInvoicesAvgPaymentDays[0]?.avg_days ?? null,
    topClientsByRevenue,
  };
}

/**
 * Fachkatalog: ACCESS-CLIENT-MODE-001
 * Alle Zahlen zählen nur Mandanten, die der Aufrufer sehen darf. Kanzleiweite Zahlen
 * bekommen damit nur Admin und Partner (Regel `{}`).
 */
export async function loadReports(
  tx: Prisma.TransactionClient,
  includeBilling: boolean,
  clientAccess: ClientAccessWhere,
) {
  const now = new Date();
  const ninetyDaysAgo = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  const visibleClient = clientAccessFilter(clientAccess);
  // Das SQL der Antwortzeit kennt den Prisma-Filter nicht; es bekommt die Mandanten als ein Array.
  let visibleSql = Prisma.empty;
  if (visibleClient.client) {
    const clients = await tx.client.findMany({ where: clientAccess, select: { id: true } });
    visibleSql = Prisma.sql`AND r.client_id = ANY(${clients.map((c) => c.id)}::uuid[])`;
  }

  const [
    requestStatusCounts,
    recentRequestStatusCounts,
    overdueRequests,
    avgResponseTime,
    topClientsByHours,
  ] = await Promise.all([
    tx.request.groupBy({
      by: ['status'],
      where: visibleClient,
      _count: { _all: true },
    }),
    // Antwortrate: derselbe Zeitraum wie die Antwortzeit; abgebrochene
    // Anforderungen erwarten keine Antwort mehr und zählen nicht mit.
    tx.request.groupBy({
      by: ['status'],
      where: {
        createdAt: { gte: ninetyDaysAgo },
        status: { not: 'CANCELLED' },
        ...visibleClient,
      },
      _count: { _all: true },
    }),
    tx.request.count({
      where: {
        status: { in: ['OPEN', 'IN_PROGRESS'] },
        // Berliner Kalendertag wie im Fristenkontrollbuch (TAX-CONTROL-STATUS-001).
        dueAt: { not: null, lt: ueberfaelligVor(now) },
        ...visibleClient,
      },
    }),
    tx.$queryRaw<Array<{ avg_seconds: number | null }>>`
      SELECT AVG(EXTRACT(EPOCH FROM (first_response.created_at - r.created_at)))::float AS avg_seconds
      FROM request r
      JOIN LATERAL (
        SELECT created_at FROM request_response
        WHERE request_id = r.id AND author_type = 'CLIENT_CONTACT'
        ORDER BY created_at ASC LIMIT 1
      ) AS first_response ON true
      WHERE r.tenant_id = app.current_tenant_id()
        AND r.created_at >= ${ninetyDaysAgo}
        ${visibleSql}
    `,
    loadTopClientsByHours(tx, ninetyDaysAgo, clientAccess),
  ]);

  // Finanzdaten werden ausschließlich für ADMIN/PARTNER abgefragt. Dadurch
  // schützt die Server-Seite auch direkte Aufrufe, nicht nur die Darstellung.
  const billing = includeBilling
    ? await loadBillingReports(tx, laufendesJahr(now), ninetyDaysAgo)
    : null;

  return {
    requestStatusCounts,
    recentRequests: {
      total: recentRequestStatusCounts.reduce((sum, row) => sum + row._count._all, 0),
      answered: recentRequestStatusCounts
        .filter((row) => row.status === 'RESPONDED' || row.status === 'CLOSED')
        .reduce((sum, row) => sum + row._count._all, 0),
    },
    overdueRequests,
    avgResponseTime: avgResponseTime[0]?.avg_seconds ?? null,
    topClientsByHours,
    billing,
  };
}
