import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';
import { hasStaffPermission } from '@/server/auth/rbac';
import { hasClientPickerOptionTx } from '@/server/clients/picker';
import { ClientPrerequisiteEmptyState } from '@/components/client-prerequisite-empty-state';
import { withTenantContext } from '@taxtronik/db';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { initialInvoiceDates } from '@/server/invoicing/date-defaults';
import { NewInvoiceForm } from './form';
import { ExternalInvoiceForm } from './external-form';

export default async function NewInvoicePage() {
  const session = await requireStaffPage();

  const { tenantId, staffId } = session.user;
  const modules = await requireStaffModulePage('invoices');

  // iter87: EXTERNAL-Upload = Ausstellen+Zustellen (INVOICE_SEND), In-App-
  // Anlage = Entwurf (INVOICE_MANAGE). Die Actions prüfen dieselbe Regel.
  const needed = modules.invoiceMode === 'EXTERNAL' ? 'INVOICE_SEND' : 'INVOICE_MANAGE';
  if (!hasStaffPermission(session, needed)) redirect('/staff/invoices');

  // ACCESS-CLIENT-MODE-001: Die Auswahl sucht serverseitig mit
  // accessibleClientsWhereFor + allowActive (ClientCombobox, Filter `active`);
  // die Seite prüft hier nur noch, ob überhaupt ein Mandant wählbar ist.
  const [hasClients, categories] = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) =>
      Promise.all([
        hasClientPickerOptionTx(tx, session, ['active']),
        tx.invoiceCategory.findMany({
          where: { active: true },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          select: { id: true, name: true },
        }),
      ]),
  );

  // iter85 (GoB): In-App-Nummern vergibt der Nummernkreis automatisch und
  // lückenlos beim Anlegen — der frühere clientseitige Vorschlag entfällt.
  // EXTERNAL trägt weiterhin die Nummer des Fremdsystems (manuell).
  const isExternal = modules.invoiceMode === 'EXTERNAL';
  const initialDates = initialInvoiceDates(isExternal ? 'EXTERNAL' : 'IN_APP');

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-4xl">
      <div className="flex items-start gap-4 mb-6">
        <Link
          href="/staff/invoices"
          aria-label="Zurück"
          className="text-disabled hover:text-secondary mt-1"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-primary mb-1">
            {isExternal ? 'PDF-Rechnung hochladen' : 'Neue Rechnung'}
          </h1>
          <p className="text-muted text-sm">
            {isExternal
              ? 'Rechnung kommt aus zentraler Rechnungssoftware — hier nur PDF + Empfänger.'
              : 'Nur aktive Mandanten (GwG-verifiziert) können Rechnungen empfangen.'}
          </p>
        </div>
      </div>

      {!hasClients ? (
        <ClientPrerequisiteEmptyState
          canCreateClient={hasStaffPermission(session, 'CLIENT_CREATE')}
        />
      ) : isExternal ? (
        <ExternalInvoiceForm categories={categories} {...initialDates} />
      ) : (
        <NewInvoiceForm {...initialDates} />
      )}
    </div>
  );
}
