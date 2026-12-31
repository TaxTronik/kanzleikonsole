import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';
import { requireStaffModulePage } from '@/server/settings/module-page';

import { withTenantContext } from '@taxtronik/db';
import { istRechnungsvorlage } from '@taxtronik/mail/rechnung-vorlagen';
import { formRevision } from '@/server/actions/form-revision';
import { invoiceCategoryState } from '@/server/actions/record-states';
import { InvoiceCategoryEditor } from './editor';

export default async function InvoiceCategoriesPage() {
  const session = await requireStaffPage({ admin: true });
  await requireStaffModulePage('invoices');
  const { tenantId, staffId } = session.user;

  const [categories, templates] = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    (tx) =>
      Promise.all([
        tx.invoiceCategory.findMany({
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        }),
        tx.emailTemplate.findMany({
          where: { active: true },
          orderBy: { name: 'asc' },
          select: { id: true, slug: true, name: true, category: true },
        }),
      ]),
  );
  // Eigene Vorlagen der Kategorie „Rechnung“; eine frühere andere Zuordnung bleibt
  // sichtbar. Die System-Vorlage „invoice-sent“ ist die Standardauswahl.
  const zugeordnet = new Set(categories.map((c) => c.emailTemplateId));
  const rechnungsvorlagen = templates.filter(
    (t) => (!t.slug && istRechnungsvorlage(t.category)) || zugeordnet.has(t.id),
  );

  return (
    <div className="min-w-0 max-w-4xl p-4 sm:p-6 lg:p-8">
      <Link href="/staff/admin" className="back-link mb-3">
        <ArrowLeft className="h-3 w-3" />
        Administration
      </Link>
      <h1 className="page-title [overflow-wrap:anywhere]">Rechnungstypen</h1>
      <p className="text-muted text-sm mb-6">
        Im Modus „Externe Rechnungen“ wählen Sie beim Hochladen einer Rechnung einen Typ aus. Jeder
        Typ kann eine eigene E-Mail-Vorlage der Kategorie „Rechnung“ verwenden.
      </p>
      <InvoiceCategoryEditor
        initial={categories.map((c) => ({
          id: c.id,
          name: c.name,
          slug: c.slug,
          emailTemplateId: c.emailTemplateId,
          active: c.active,
          revision: formRevision(invoiceCategoryState(c)),
        }))}
        emailTemplates={rechnungsvorlagen.map((t) => ({ id: t.id, name: t.name }))}
      />
    </div>
  );
}
