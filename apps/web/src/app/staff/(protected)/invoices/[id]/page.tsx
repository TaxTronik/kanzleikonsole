import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, FileText } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { canAccessClientTx, hasStaffPermission } from '@/server/auth/rbac';
import { withTenantContext, type InvoiceFormat, type InvoiceStatus } from '@taxtronik/db';
import { documentVersionMime } from '@taxtronik/db/document-version-mime';
import { computeVatTotals } from '@/server/invoicing/vat';
import { MarkSentForm } from './mark-sent-form';
import { DocumentActions } from '@/components/document-actions';
import { InvoiceFormatDownload } from './invoice-format-download';
import { InvoiceStatusActions } from './invoice-status-actions';
import { MailDeliveryStatusList } from '@/components/mail-delivery-status';
import { loadMailDeliveryTx } from '@/server/mail/delivery-status';
import { invoiceMailRecipientsTx } from '@/server/invoicing/mail-recipients';
import { eInvoiceGaps } from '@/server/invoicing/einvoice-gaps';
import { readSellerInfoTx } from '@/server/settings/tenant-settings';

import { fmtDateShort, fmtEUR } from '@/lib/fmt';
import { INVOICE_STATUS_LABELS } from '@/lib/domain-labels';
import { notFoundUnlessUuid } from '@/lib/page-uuid';

const formatLabels: Record<string, string> = {
  PDF: 'PDF',
  // XRechnung (reine XML) ist das strikt EN-16931-/PDF-A-konforme Leitformat für
  // B2B/B2G. ZUGFeRD ist ein Hybrid-PDF mit eingebetteter Factur-X-XML — kein
  // strikt validiertes PDF/A-3 (nicht eingebettete Standard-Fonts).
  XRECHNUNG: 'XRechnung (XML) — führend',
  ZUGFERD: 'ZUGFeRD/Factur-X (Hybrid-PDF, EN 16931)',
};

const statusBadges: Record<InvoiceStatus, string> = {
  DRAFT: 'badge-gray',
  SENT: 'badge-yellow',
  PAID: 'badge-green',
  OVERDUE: 'badge-red',
  CANCELLED: 'badge-gray',
};

/**
 * INV-STORNO-REFERENCE-001: Ein versendeter Korrekturbeleg (gesetzte
 * Originalreferenz) wird nicht erneut storniert; die Action weist den Aufruf
 * ebenfalls ab. Sein Entwurf bleibt abbrechbar.
 */
function isCancellable(inv: { status: InvoiceStatus; stornoOfId: string | null }): boolean {
  if (inv.status === 'CANCELLED') return false;
  return !inv.stornoOfId || inv.status === 'DRAFT';
}

export default async function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireStaffPage();
  await requireStaffModulePage('invoices');

  const { id } = await params;
  notFoundUnlessUuid(id);
  const { tenantId, staffId } = session.user;

  const data = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) => {
      const row = await tx.invoice.findUnique({
        where: { id },
        include: {
          client: true,
          positions: { orderBy: { position: 'asc' } },
          document: true,
          stornoOf: { select: { id: true, number: true, paidAt: true } },
          stornoBy: { select: { id: true, number: true, status: true } },
          stbvvQuoteExports: { select: { quoteId: true } },
        },
      });
      // Zugriffsmodell (vertraulich-Flag / RESTRICTED): Rechnung eines
      // gesperrten Mandanten verhält sich wie nicht vorhanden.
      if (row && !(await canAccessClientTx(tx, session, row.clientId))) return null;
      if (!row) return null;

      const artifactOr: Array<{ id: string } | { title: { in: string[] } }> = [
        {
          title: { in: [`Rechnung ${row.number} (ZUGFeRD)`, `Rechnung ${row.number} (XRechnung)`] },
        },
      ];
      if (row.documentId) artifactOr.push({ id: row.documentId });

      const artifacts = await tx.document.findMany({
        where: {
          tenantId,
          clientId: row.clientId,
          classification: 'GOBD_INVOICE',
          // Den Titel eines Uploads wählt der Kontakt selbst; er ist nie ein Rechnungsbeleg der Kanzlei.
          origin: { notIn: ['PORTAL_UPLOAD', 'PORTAL_ASSISTANCE'] },
          deletedAt: null,
          versions: { some: {} },
          OR: artifactOr,
        },
        orderBy: { createdAt: 'desc' },
        include: {
          versions: { orderBy: { versionNo: 'desc' }, take: 1, select: { mimeType: true } },
        },
      });
      // F-08: Zustellstatus der Rechnungsmail(s) statt pauschal „versendet".
      const mail = await loadMailDeliveryTx(tx, { resourceType: 'invoice', resourceIds: [row.id] });

      const { recipients } = await invoiceMailRecipientsTx(tx, row.clientId);

      return {
        invoice: row,
        artifacts: artifacts.map(({ versions, ...document }) => ({
          ...document,
          mimeType: documentVersionMime(document, versions[0]),
        })),
        mail: mail.get(row.id),
        noMailRecipient: recipients.length === 0 && !mail.has(row.id) && row.status !== 'CANCELLED',
        eInvoiceGaps:
          row.status === 'DRAFT' ? eInvoiceGaps(row, await readSellerInfoTx(tx, tenantId)) : [],
      };
    },
  );

  if (!data) notFound();
  const inv = data.invoice;
  const invoiceDocuments = data.artifacts;
  const hasXRechnung = invoiceDocuments.some(
    (d) =>
      d.title === `Rechnung ${inv.number} (XRechnung)` || d.mimeType.toLowerCase().includes('xml'),
  );
  const hasZugferd = invoiceDocuments.some(
    (d) => d.id === inv.documentId || d.title === `Rechnung ${inv.number} (ZUGFeRD)`,
  );
  const canGenerateFormats = inv.format !== 'PDF';

  // iter87: Buttons nur mit Einzelrecht zeigen — die Actions prüfen selbst
  // (UI-Ausblendung ist Komfort, kein Schutz).
  const canManage = hasStaffPermission(session, 'INVOICE_MANAGE');
  const canSend = hasStaffPermission(session, 'INVOICE_SEND');

  // iter86: USt-Ausweis je Steuersatz-Gruppe (§ 14 Abs. 4 Nr. 8 UStG).
  const vatGroups = computeVatTotals(
    inv.positions.map((p) => ({ netAmount: Number(p.netAmount), vatRate: Number(p.vatRate) })),
  ).groups;

  return (
    <div className="p-8 max-w-4xl">
      <div className="flex items-start gap-4 mb-6">
        <Link
          href="/staff/invoices"
          aria-label="Zurück"
          className="text-disabled hover:text-secondary mt-1"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div className="flex-1">
          <div className="flex items-center gap-3 mb-1">
            <h1 className="text-2xl font-bold text-primary">Rechnung {inv.number}</h1>
            <span className={statusBadges[inv.status]}>{INVOICE_STATUS_LABELS[inv.status]}</span>
            {inv.stornoOfId && <span className="badge-red">Stornorechnung</span>}
            {inv.reverseCharge && <span className="badge-gray">Reverse-Charge § 13b</span>}
          </div>
          {inv.stornoOf && (
            <p className="text-xs text-red-700">
              Storno zu Rechnung{' '}
              <Link href={`/staff/invoices/${inv.stornoOf.id}`} className="underline">
                {inv.stornoOf.number}
              </Link>
            </p>
          )}
          <CancelledBy corrections={inv.stornoBy} />
          {inv.reverseCharge && (
            <p className="text-xs text-secondary">
              Steuerschuldnerschaft des Leistungsempfängers (§ 13b UStG) — die USt schuldet der
              Mandant.
            </p>
          )}
          <p className="text-muted text-sm">
            an{' '}
            <Link href={`/staff/clients/${inv.client.id}`} className="hover:underline">
              {inv.client.name}
            </Link>
            {' · '}
            {formatLabels[inv.format]}
          </p>
          <MailDeliveryStatusList summaries={data.mail} className="text-xs mt-1" />
          {data.noMailRecipient && (
            <p className="text-xs text-amber-700 mt-1">
              Keine E-Mail-Adresse hinterlegt: Der Mandant hat weder eine Rechnungsadresse noch
              einen Kontakt mit aktiver Benachrichtigung. Die Rechnung erscheint nur im
              Mandantenportal.
            </p>
          )}
        </div>
      </div>

      {inv.stornoOfId && inv.status === 'DRAFT' && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-4 mb-6 text-sm text-amber-800">
          <strong>Korrekturbeleg noch nicht zugestellt.</strong> Dieser Storno-/ Korrekturbeleg ist
          ein Entwurf und wurde (noch) nicht an den Mandanten versendet. Die
          Umsatzsteuer-Berichtigung wird erst mit der Zustellung wirksam (§ 14c Abs. 1 i. V. m. § 17
          UStG) — bitte den Beleg {canSend ? 'unten versenden' : 'manuell versenden'} bzw. bei einer
          Fremdsystem-Rechnung dort ausstellen.
        </div>
      )}

      <EInvoiceGaps gaps={data.eInvoiceGaps} />
      <InternalNotes invoice={inv} />

      <div className="grid grid-cols-2 gap-4 mb-6 md:grid-cols-4">
        <KV label="Betreff" value={inv.subject} />
        <KV label="Rechnungsdatum" value={fmtDateShort(inv.issueDate)} />
        <KV
          label="Leistungszeitraum"
          value={fmtPeriod(inv.servicePeriodStart, inv.servicePeriodEnd)}
        />
        <KV label="Fällig" value={inv.stornoOfId ? '—' : fmtDateShort(inv.dueDate)} />
      </div>

      <div className="card overflow-hidden mb-6">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-gray-50 border-b border-default">
              <th className="th">Pos</th>
              <th className="th">Beschreibung</th>
              <th className="th th-right">Menge</th>
              <th className="th th-right">Einzelpreis</th>
              <th className="th th-right">USt %</th>
              <th className="th th-right">Netto</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {inv.positions.map((p) => (
              <tr key={p.id}>
                <td className="px-6 py-3 text-muted">{p.position}</td>
                <td className="px-6 py-3 text-primary">{p.description}</td>
                <td className="px-6 py-3 text-right font-mono tabular-nums text-secondary">
                  {Number(p.quantity).toLocaleString('de-DE')} {p.unit}
                </td>
                <td className="td-num">{fmtEUR(p.unitPrice)}</td>
                <td className="td-num">{Number(p.vatRate).toLocaleString('de-DE')}</td>
                <td className="td-num">{fmtEUR(p.netAmount)}</td>
              </tr>
            ))}
            <tr className="bg-gray-50">
              <td colSpan={5} className="px-6 py-3 text-right text-secondary">
                Netto
              </td>
              <td className="td-num">{fmtEUR(inv.netAmount)}</td>
            </tr>
            {/* iter86: USt-Ausweis je Steuersatz-Gruppe (§ 14 Abs. 4 Nr. 8 UStG) */}
            {vatGroups.map((g) => (
              <tr key={g.rate} className="bg-gray-50">
                <td colSpan={5} className="px-6 py-3 text-right text-secondary">
                  USt ({g.rate.toLocaleString('de-DE')} %)
                </td>
                <td className="td-num">{fmtEUR(g.vat)}</td>
              </tr>
            ))}
            <tr className="bg-gray-100 font-bold">
              <td colSpan={5} className="px-6 py-3 text-right text-primary">
                Brutto
              </td>
              <td className="px-6 py-3 text-right font-mono tabular-nums text-primary">
                {fmtEUR(inv.totalAmount)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <InvoiceNotes invoice={inv} />

      {invoiceDocuments.length > 0 && (
        <div className="card p-4 mb-6">
          <h3 className="text-xs font-medium text-muted uppercase tracking-wide mb-3">
            Rechnungsdateien
          </h3>
          <div className="divide-y divide-border-subtle">
            {invoiceDocuments.map((doc) => (
              <div
                key={doc.id}
                className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 flex items-center gap-3">
                  <FileText className="h-4 w-4 text-muted shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-secondary truncate">{doc.title}</p>
                    <p className="text-xs text-disabled">{doc.mimeType}</p>
                  </div>
                </div>
                <DocumentActions
                  documentId={doc.id}
                  documentTitle={doc.title}
                  mimeType={doc.mimeType}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {canGenerateFormats && !hasXRechnung && (
          <InvoiceFormatDownload
            href={`/api/staff/invoices/${inv.id}/xrechnung`}
            label="XRechnung (XML)"
            title="XRechnung 3.0 (XML) herunterladen"
          />
        )}
        {canGenerateFormats && !hasZugferd && (
          <InvoiceFormatDownload
            href={`/api/staff/invoices/${inv.id}/zugferd`}
            label="ZUGFeRD (PDF)"
            title="ZUGFeRD/Factur-X PDF (mit eingebetteter XRechnung-XML) herunterladen"
          />
        )}
        {inv.status === 'DRAFT' && canSend && <MarkSentForm invoiceId={inv.id} />}
        {canManage && (
          <InvoiceStatusActions
            invoiceId={inv.id}
            invoiceNumber={inv.number}
            isPaid={inv.status === 'PAID'}
            showMarkPaid={inv.status === 'SENT' || inv.status === 'OVERDUE'}
            showCancel={isCancellable(inv)}
          />
        )}
      </div>
    </div>
  );
}

/** Gedruckte Hinweise; bei einer hochgeladenen PDF eine Notiz der Kanzlei. */
function InvoiceNotes({ invoice }: { invoice: { notes: string | null; format: InvoiceFormat } }) {
  if (!invoice.notes) return null;
  return (
    <div className="card p-6 mb-6">
      <h3 className="text-xs font-medium text-muted uppercase tracking-wide mb-2">
        {invoice.format === 'PDF' ? 'Interne Notiz' : 'Hinweise auf der Rechnung'}
      </h3>
      <p className="text-sm text-secondary whitespace-pre-wrap">{invoice.notes}</p>
    </div>
  );
}

function fmtPeriod(start: Date | null, end: Date | null): string {
  return start && end ? `${fmtDateShort(start)} – ${fmtDateShort(end)}` : '—';
}

/** INV-STORNO-REFERENCE-001: Ein abgebrochener Korrekturbeleg-Entwurf storniert nichts. */
function CancelledBy({
  corrections,
}: {
  corrections: Array<{ id: string; number: string; status: InvoiceStatus }>;
}) {
  const effective = corrections.filter((s) => s.status !== 'CANCELLED');
  if (effective.length === 0) return null;
  return (
    <p className="text-xs text-amber-700">
      Storniert durch{' '}
      {effective.map((s, i) => (
        <span key={s.id}>
          {i > 0 && ', '}
          <Link href={`/staff/invoices/${s.id}`} className="underline">
            {s.number}
          </Link>
          {s.status === 'DRAFT' && (
            <span className="font-medium"> (Entwurf — noch nicht zugestellt)</span>
          )}
        </span>
      ))}
    </p>
  );
}

function EInvoiceGaps({ gaps }: { gaps: string[] }) {
  if (gaps.length === 0) return null;
  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 p-4 mb-6 text-sm text-amber-800">
      <strong>E-Rechnung unvollständig.</strong> Prüfprogramme des Empfängers können die Datei
      abweisen. Vor dem Versand ergänzen: {gaps.join('; ')}.
    </div>
  );
}

/** Bearbeitungsvermerke der Kanzlei: nur hier, nie im gedruckten Feld `notes`. */
function InternalNotes({
  invoice,
}: {
  invoice: {
    status: InvoiceStatus;
    clientId: string;
    paidAt: Date | null;
    stornoOf: { paidAt: Date | null } | null;
    stornoBy: Array<{ status: InvoiceStatus }>;
    stbvvQuoteExports: Array<{ quoteId: string }>;
  };
}) {
  // Ein als bezahlt vermerkter Korrekturbeleg ist erstattet oder verrechnet.
  const refundDue = invoice.stornoOf
    ? !['CANCELLED', 'PAID'].includes(invoice.status) && invoice.stornoOf.paidAt !== null
    : invoice.status === 'CANCELLED' &&
      invoice.paidAt !== null &&
      !invoice.stornoBy.some((s) => s.status === 'PAID');
  return (
    <>
      {refundDue && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-4 mb-6 text-sm text-amber-800">
          <strong>Das Original war bereits bezahlt.</strong> Rückzahlung oder Verrechnung gesondert
          veranlassen; die Anwendung löst keine Zahlung aus.
        </div>
      )}
      {invoice.status === 'DRAFT' && invoice.stbvvQuoteExports.length > 0 && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-4 mb-6 text-sm text-amber-800">
          <strong>Fachlicher Entwurf aus einer StBVV-Kalkulation.</strong> Vor dem Versand
          Leistungszeitraum, Voraussetzungen, Vorschüsse und Angemessenheit prüfen. Berechnung:{' '}
          <Link href={`/staff/clients/${invoice.clientId}/stbvv`} className="underline">
            Gebührenkalkulationen
          </Link>
          .
        </div>
      )}
    </>
  );
}

function KV({ label, value }: { label: string; value: string }) {
  return (
    <div className="card p-4">
      <p className="eyebrow">{label}</p>
      <p className="text-sm font-medium text-primary">{value}</p>
    </div>
  );
}
