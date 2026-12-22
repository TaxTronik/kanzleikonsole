import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';

import { withTenantContext } from '@taxtronik/db';
import { formRevision } from '@/server/actions/form-revision';
import { emailTemplateState } from '@/server/actions/record-states';
import { readInstanzName } from '@/server/settings/instanz-name';
import { EmailTemplateEditor } from './editor';
import { SYSTEM_STANDARD } from './system-vorlagen';

export default async function EmailTemplatesPage() {
  const session = await requireStaffPage({ admin: true });
  const { tenantId, staffId } = session.user;

  const ctx = { tenantId, actorId: staffId, actorType: 'STAFF' as const };
  const [templates, instanzName] = await Promise.all([
    withTenantContext(ctx, (tx) =>
      tx.emailTemplate.findMany({
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      }),
    ),
    readInstanzName(ctx),
  ]);

  // System-Slugs ohne eigene Fassung der Kanzlei bleiben sichtbar und lassen sich
  // anpassen (die Vorlagen kommen nicht per Migration; es gilt der Standardtext).
  const vorhanden = new Set(templates.map((t) => t.slug));
  const systemStandard = SYSTEM_STANDARD.filter((v) => !vorhanden.has(v.slug));

  return (
    <div className="min-w-0 max-w-4xl p-4 sm:p-6 lg:p-8">
      <Link href="/staff/admin" className="back-link mb-3">
        <ArrowLeft className="h-3 w-3" />
        Administration
      </Link>
      <h1 className="page-title [overflow-wrap:anywhere]">E-Mail-Vorlagen</h1>
      <p className="text-muted text-sm mb-6">
        Wiederverwendbare Mail-Bausteine (Erinnerungen, Begleitschreiben, Jahresabschluss-Vorlage).
        Werden vom Workflow-Schritt „E-Mail an Mandant" referenziert — Änderungen wirken sofort auf
        alle Workflows, die diese Vorlage benutzen.
      </p>

      <EmailTemplateEditor
        initial={templates.map((t) => ({
          id: t.id,
          slug: t.slug,
          name: t.name,
          category: t.category,
          subject: t.subject,
          bodyMd: t.bodyMd,
          active: t.active,
          revision: formRevision(emailTemplateState(t)),
        }))}
        systemStandard={systemStandard}
        instanzName={instanzName}
      />
    </div>
  );
}
