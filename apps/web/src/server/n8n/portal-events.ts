import 'server-only';

// =============================================================================
// Ereignisse für n8n aus dem Portal (ACCESS-TENANT-RLS-001).
//
// Das Portal liest weder Verbindung noch Routen oder Geheimnisse der Kanzlei. Die
// Datenbankfunktion legt das Ereignis aus dem eigenen Vorgang des Kontakts an (Nutzdaten und
// Dedupe-Schlüssel baut sie selbst), der Worker plant und stellt zu. Das Portal stößt ihn nur
// an; geht der Anstoß verloren, findet der nächste Reconcile-Lauf das Ereignis. Hochgeladene
// Dokumente meldet der Worker nach seiner Prüfung selbst (upload-abschluss).
//
// Erst nach dem Commit der fachlichen Transaktion aufrufen. Ein Fehler wird protokolliert und
// bricht den abgeschlossenen Vorgang nicht ab.
// =============================================================================

import { Prisma } from '@prisma/client';
import { withTenantContext, type TenantContext } from '@taxtronik/db/tenant-context';
import { log } from '@/server/logger';
import { setzeAnstoss } from '@/server/mail/kick';

export type PortalEreignis =
  | { art: 'anforderung-beantwortet'; requestId: string }
  | { art: 'formular-abgegeben'; submissionId: string; requestId: string | null };

function aufruf(ereignis: PortalEreignis): Prisma.Sql {
  switch (ereignis.art) {
    case 'anforderung-beantwortet':
      return Prisma.sql`app.portal_event_request_answered(${ereignis.requestId}::uuid)`;
    case 'formular-abgegeben':
      return Prisma.sql`app.portal_event_form_submitted(
        ${ereignis.submissionId}::uuid, ${ereignis.requestId}::uuid)`;
  }
}

export async function meldePortalEreignis(
  ctx: TenantContext,
  ereignis: PortalEreignis,
): Promise<void> {
  try {
    const [zeile] = await withTenantContext(
      ctx,
      (tx) => tx.$queryRaw<Array<{ id: string | null }>>`SELECT ${aufruf(ereignis)}::text AS id`,
    );
    if (!zeile?.id) return;
    await setzeAnstoss('n8nOutboxReconcile');
  } catch (error) {
    log.error(
      { component: 'n8n-portal', art: ereignis.art, err: (error as Error).message },
      'portal event not handed over',
    );
  }
}
