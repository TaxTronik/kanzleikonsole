import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';

import { withTenantContext } from '@taxtronik/db';
import { formRevision } from '@/server/actions/form-revision';
import { requestTemplateState } from '@/server/actions/record-states';
import { RequestTemplateEditor } from './editor';

export default async function RequestTemplatesPage() {
  const session = await requireStaffPage({ admin: true });
  const { tenantId, staffId } = session.user;

  const [templates, formTemplates] = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) =>
      Promise.all([
        tx.requestTemplate.findMany({
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          include: { formTemplate: { select: { id: true, name: true } } },
        }),
        tx.formTemplate.findMany({
          where: { active: true },
          orderBy: { name: 'asc' },
          select: { id: true, name: true },
        }),
      ]),
  );

  return (
    <div className="min-w-0 max-w-4xl p-4 sm:p-6 lg:p-8">
      <Link href="/staff/admin" className="back-link mb-3">
        <ArrowLeft className="h-3 w-3" />
        Administration
      </Link>
      <h1 className="page-title [overflow-wrap:anywhere]">Anforderungs-Vorlagen</h1>
      <p className="text-muted text-sm mb-6">
        Wiederkehrende Anforderungen (FiBu, Lohnunterlagen, Jahresabschluss-Belege …) einmal
        definieren — beim Anlegen einer Anforderung schnell auswählen. Optional ein Formular
        verknüpfen, das der Mandant gleich mit ausfüllt.
      </p>

      <RequestTemplateEditor
        initial={templates.map((t) => ({
          id: t.id,
          name: t.name,
          category: t.category,
          title: t.title,
          description: t.description,
          priority: t.priority,
          dueAfterDays: t.dueAfterDays,
          formTemplateId: t.formTemplateId,
          formTemplateName: t.formTemplate?.name ?? null,
          active: t.active,
          revision: formRevision(requestTemplateState(t)),
        }))}
        formTemplates={formTemplates}
      />
    </div>
  );
}
