// =============================================================================
// /staff/forms/[id] — Formular-Editor
// =============================================================================

import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { withTenantContext } from '@taxtronik/db';
import { optionsToText } from '@/lib/auswahl-optionen';
import { notFoundUnlessUuid } from '@/lib/page-uuid';
import { formRevision } from '@/server/actions/form-revision';
import { formTemplateState } from '@/server/actions/record-states';
import { FormEditor } from './editor';

export default async function FormEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireStaffPage();
  await requireStaffModulePage('forms');
  const { id } = await params;
  notFoundUnlessUuid(id);
  const { tenantId, staffId } = session.user;

  const tpl = await withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, (tx) =>
    tx.formTemplate.findUnique({
      where: { id },
      include: { fields: { orderBy: { position: 'asc' } } },
    }),
  );
  if (!tpl) notFound();

  return (
    <div className="p-8 max-w-4xl">
      <Link href="/staff/forms" className="back-link">
        <ArrowLeft className="h-4 w-4" /> Zurück zu Vorlagen
      </Link>
      <h1 className="text-2xl font-bold text-primary mb-1">{tpl.name}</h1>
      <p className="text-muted text-sm mb-6">
        Felder definieren und speichern. Bei Versand pro Mandant wird das Formular im Portal mit den
        hier definierten Feldern angezeigt.
      </p>

      <FormEditor
        templateId={tpl.id}
        revision={formRevision(formTemplateState(tpl))}
        initialDescription={tpl.description ?? ''}
        initialIntroMd={tpl.introMd ?? ''}
        initialFields={tpl.fields.map((f) => ({
          key: f.key,
          label: f.label,
          type: f.type,
          required: f.required,
          helpText: f.helpText ?? '',
          defaultValue: f.defaultValue ?? '',
          minValue: f.minValue ?? '',
          maxValue: f.maxValue ?? '',
          options: optionsToText(f.options),
        }))}
      />
    </div>
  );
}
