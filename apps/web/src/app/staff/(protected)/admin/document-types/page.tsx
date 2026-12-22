import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';

import { withTenantContext } from '@taxtronik/db';
import { countsBy, idsOf } from '@/server/db/counts-by';
import { formRevision } from '@/server/actions/form-revision';
import { documentTypeState } from '@/server/actions/record-states';
import { DocumentTypeEditor } from './editor';

export default async function DocumentTypesPage() {
  const session = await requireStaffPage({ admin: true });
  const { tenantId, staffId } = session.user;

  const { types, documentCount } = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) => {
      const types = await tx.documentType.findMany({
        orderBy: [{ builtin: 'desc' }, { sortOrder: 'asc' }, { name: 'asc' }],
      });
      // Nur aktive Dokumente zählen — soft-gelöschte sind aus Sicht der
      // Verwaltung „weg" (Aufbewahrung läuft im Object-Store separat).
      const documents = await tx.document.groupBy({
        by: ['documentTypeId'],
        where: { documentTypeId: { in: idsOf(types) }, deletedAt: null },
        _count: { _all: true },
      });
      return { types, documentCount: countsBy(documents, 'documentTypeId') };
    },
  );

  return (
    <div className="min-w-0 max-w-4xl p-4 sm:p-6 lg:p-8">
      <Link href="/staff/admin" className="back-link mb-3">
        <ArrowLeft className="h-3 w-3" />
        Administration
      </Link>
      <h1 className="page-title [overflow-wrap:anywhere]">Datei-Typen</h1>
      <p className="text-muted text-sm mb-6">
        Jedes Dokument hat einen Typ. Der Typ trägt die <strong>Schutzstufe</strong>, die Bucket und
        Object-Lock-Modus steuert — genau drei Stufen:
        <em> Kein Lock</em>, <em>GwG · 5 Jahre Grundlock + fachliche Prüfung</em>, <em>GoBD</em>.
        Bei GoBD wird zusätzlich die dokumentartabhängige Frist von 6, 8 oder 10 Jahren festgelegt.
        Bei GwG können andere Gesetze länger verpflichten; spätestens nach zehn Jahren ist zu
        vernichten. Die 7 Kern-Typen sind gesetzlich fixiert und nicht änderbar. Eigene Typen (z. B.
        „Arbeitspapiere") können Sie ergänzen und einer Stufe zuweisen; die Stufe ist nach Anlage
        unveränderbar.
      </p>
      <DocumentTypeEditor
        initial={types.map((t) => ({
          id: t.id,
          name: t.name,
          tier: t.tier,
          retentionYears: t.retentionYears,
          builtin: t.builtin,
          active: t.active,
          docCount: documentCount(t.id),
          revision: formRevision(documentTypeState(t)),
        }))}
      />
    </div>
  );
}
