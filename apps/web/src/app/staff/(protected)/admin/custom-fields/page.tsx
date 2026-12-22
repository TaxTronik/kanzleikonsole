import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';

import { withTenantContext } from '@taxtronik/db';
import { formRevision } from '@/server/actions/form-revision';
import { customFieldState } from '@/server/actions/record-states';
import { CustomFieldsEditor } from './editor';

export default async function CustomFieldsAdminPage() {
  const session = await requireStaffPage({ admin: true });
  const { tenantId, staffId } = session.user;

  const fields = await withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, (tx) =>
    tx.clientCustomFieldDef.findMany({
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    }),
  );

  // Normalize options JSON (Prisma JsonValue) into our typed shape for the editor.
  const initial = fields.map((f) => ({
    id: f.id,
    key: f.key,
    label: f.label,
    type: f.type as
      'TEXT' | 'TEXTAREA' | 'NUMBER' | 'MONEY' | 'DATE' | 'SELECT' | 'CHECKBOX' | 'URL',
    helpText: f.helpText,
    appliesTo: f.appliesTo as Array<'NATPERS' | 'JURPERS' | 'PERSGES'>,
    options: Array.isArray(f.options)
      ? (f.options as Array<{ value: string; label: string }>)
      : null,
    active: f.active,
    revision: formRevision(customFieldState(f)),
  }));

  return (
    <div className="min-w-0 max-w-4xl p-4 sm:p-6 lg:p-8">
      <Link href="/staff/admin" className="back-link mb-3">
        <ArrowLeft className="h-3 w-3" />
        Administration
      </Link>
      <h1 className="page-title [overflow-wrap:anywhere]">Eigene Mandantenfelder</h1>
      <p className="text-muted text-sm mb-6">
        Definieren Sie eigene Felder (z. B. „Branche", „Mitarbeiteranzahl"), die zusätzlich zu den
        Standard-Stammdaten am Mandanten erscheinen. Pro Mandantentyp einschränkbar.
      </p>

      <CustomFieldsEditor initial={initial} />
    </div>
  );
}
