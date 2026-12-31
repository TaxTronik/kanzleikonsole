import { NextResponse, type NextRequest } from 'next/server';
import { getClientIp, checkStaffExportLimit } from '@/server/rate-limit';
import { staffAuth } from '@/server/auth/staff';
import { accessibleClientsWhereFor } from '@/server/auth/rbac';
import { clientAccessFilter } from '@/server/auth/client-access-filter';
import { withTenantContext } from '@taxtronik/db';
import { evidenceService } from '@/server/container';
import { isModeModuleEnabled, readModules } from '@/server/settings/modules';
import {
  toCsv,
  csvResponse,
  truncationNote,
  applyRowCap,
  MAX_EXPORT_ROWS,
  type CsvColumn,
} from '@/server/export/csv';
import { berlinYmd, fmtDateMedium } from '@/lib/fmt';

export async function GET(req: NextRequest) {
  const session = await staffAuth();
  if (!session?.user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const { tenantId, staffId } = session.user;
  const ctx = { tenantId, actorId: staffId, actorType: 'STAFF' as const };
  if (!isModeModuleEnabled(await readModules(ctx), 'invoices')) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  // Per-User-Rate-Limit (Defense in Depth): Exporte sind teuer + datenreich.
  const rl = await checkStaffExportLimit('invoices', staffId);
  if (!rl.ok) {
    return NextResponse.json({ error: 'rate_limited', retryAfter: rl.retryAfter }, { status: 429 });
  }

  const sp = req.nextUrl.searchParams;
  const status = sp.get('status');

  const { rows, truncated } = await withTenantContext(ctx, async (tx) => {
    // Zugriffsmodell (vertraulich-Flag / RESTRICTED): Rechnungen gesperrter
    // Mandanten tauchen nicht im CSV auf.
    const list = await tx.invoice.findMany({
      where: {
        ...clientAccessFilter(await accessibleClientsWhereFor(tx, session)),
        ...(status && ['DRAFT', 'SENT', 'PAID', 'OVERDUE', 'CANCELLED'].includes(status)
          ? { status: status as 'DRAFT' | 'SENT' | 'PAID' | 'OVERDUE' | 'CANCELLED' }
          : {}),
      },
      // An der Obergrenze entscheidet die Reihenfolge, welche Rechnungen fehlen.
      orderBy: [{ issueDate: 'desc' }, { id: 'desc' }],
      take: MAX_EXPORT_ROWS + 1, // +1 zur Trunkierungs-Erkennung
      include: { client: { select: { name: true, datevNo: true } } },
    });
    const { rows: out, truncated } = applyRowCap(list);
    await evidenceService.record(tx, {
      tenantId,
      actorType: 'STAFF',
      actorId: staffId,
      action: 'invoices.export.csv',
      resourceType: 'invoice',
      after: { rows: out.length, truncated, status: status ?? 'all' },
      ip: getClientIp(req.headers),
      userAgent: req.headers.get('user-agent'),
    });
    return { rows: out, truncated };
  });

  const cols: CsvColumn<(typeof rows)[number]>[] = [
    { key: 'number', label: 'Rechnungs-Nr.', accessor: (r) => r.number },
    { key: 'issueDate', label: 'Datum', accessor: (r) => fmtDateMedium(r.issueDate) },
    // Ein Korrekturbeleg fordert keine Zahlung (INV-STORNO-REFERENCE-001).
    {
      key: 'dueDate',
      label: 'Fällig',
      accessor: (r) => (r.stornoOfId ? '' : fmtDateMedium(r.dueDate)),
    },
    { key: 'status', label: 'Status', accessor: (r) => r.status },
    { key: 'format', label: 'Format', accessor: (r) => r.format },
    { key: 'client', label: 'Mandant', accessor: (r) => r.client.name },
    { key: 'clientDatev', label: 'Mandant DATEV', accessor: (r) => r.client.datevNo ?? '' },
    { key: 'subject', label: 'Betreff', accessor: (r) => r.subject },
    { key: 'netAmount', label: 'Netto', accessor: (r) => Number(r.netAmount.toString()) },
    // iter86: NULL = Mischsätze (Satz lebt an den Positionen) oder
    // EXTERNAL-PDF (Ausweis in der Datei) → leere Zelle statt falscher 0.
    {
      key: 'vatRate',
      label: 'USt-Satz %',
      accessor: (r) => (r.vatRate === null ? '' : Number(r.vatRate.toString())),
    },
    { key: 'vatAmount', label: 'USt', accessor: (r) => Number(r.vatAmount.toString()) },
    { key: 'totalAmount', label: 'Brutto', accessor: (r) => Number(r.totalAmount.toString()) },
    { key: 'sentAt', label: 'Versendet', accessor: (r) => r.sentAt },
    { key: 'paidAt', label: 'Bezahlt', accessor: (r) => r.paidAt },
  ];

  return csvResponse(
    `rechnungen-${berlinYmd(new Date())}`,
    toCsv(rows, cols, truncated ? { truncatedNote: truncationNote(MAX_EXPORT_ROWS) } : undefined),
    { truncated },
  );
}
