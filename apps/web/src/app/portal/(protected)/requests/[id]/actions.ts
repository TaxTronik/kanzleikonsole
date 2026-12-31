'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { withTenantContext } from '@taxtronik/db';
import { documentVersionReadiness, NEUESTE_FASSUNG } from '@taxtronik/db/document-version-ready';
import { meldePortalEreignis } from '@/server/n8n/portal-events';
import { acceptClientResponseTx, notifyClientResponseTx } from '@/server/requests/client-response';
import { checkPortalWriteLimit } from '@/server/rate-limit';
import { portalAction, ActionError, type ActionResult } from '@/server/actions/portal-action';
import { audit } from '@/server/actions/audit';
import { formDefault, parseFormData } from '@/server/actions/form-data';

const ResponseSchema = z.object({
  requestId: z.string().uuid(),
  message: z.string().min(1).max(5000),
  documentId: formDefault('', z.string().uuid().optional().or(z.literal(''))),
});

export async function addPortalResponseAction(formData: FormData): Promise<ActionResult> {
  return portalAction({
    run: async (g) => {
      const { tenantId, contactId, clientId, ctx } = g;

      // S4: globaler Portal-Schreib-Backstop. Notification-Idempotenz greift
      // hier nicht (jede Response-ID ist neu) — Symmetrie zu NEW4.
      const rl = await checkPortalWriteLimit(contactId);
      if (!rl.ok) {
        return {
          ok: false,
          error: `Zu viele Aktionen. Bitte ${Math.ceil(rl.retryAfter / 60)} Min. warten.`,
        };
      }

      const parsed = parseFormData(ResponseSchema, formData, {
        absentAsNull: true,
        errorMessage: 'Validierungsfehler.',
      });
      if (!parsed.ok) return parsed;
      const { requestId, message, documentId } = parsed.data;

      const answered = await withTenantContext(ctx, async (tx) => {
        // Sicherheits-Check: gehört der Request wirklich diesem Mandanten?
        const req = await tx.request.findFirst({
          where: { id: requestId, clientId },
          select: { status: true },
        });
        if (!req) throw new ActionError('Anforderung nicht gefunden.');
        const [managed] = await tx.$queryRaw<
          Array<{ managed: boolean }>
        >`SELECT app.interaction_request(${requestId}::uuid) AS managed`;
        if (managed?.managed)
          throw new ActionError('Bitte antworten Sie im Portalbereich Rückmeldungen.');
        if (req.status !== 'OPEN' && req.status !== 'IN_PROGRESS') {
          throw new ActionError('Diese Anforderung ist bereits abgeschlossen.');
        }

        // H7: Document-Owner-Check. Ohne diese Prüfung könnte ein Portal-User
        // per geratener Document-UUID ein fremdes Dokument an die eigene
        // Anfrage hängen — UUID-Raten ist zwar unwahrscheinlich, aber die
        // Prüfung kostet eine Zeile und schließt die Lücke definitiv. Freigabe und
        // Löschung zählen wie beim Download (DOC-PORTAL-SHARING-001); der eigene
        // Upload ist beim Anlegen bereits freigegeben.
        if (documentId) {
          const doc = await tx.document.findFirst({
            where: {
              id: documentId,
              clientId,
              deletedAt: null,
              sharedWithClientAt: { not: null },
            },
            select: { versions: NEUESTE_FASSUNG },
          });
          if (!doc) throw new ActionError('Dokument nicht gefunden.');
          // Läuft die Prüfung noch, geht die Antwort ab; den Stand zeigt die Seite.
          const [fassung] = doc.versions;
          if (fassung && documentVersionReadiness(fassung) === 'scan_rejected') {
            throw new ActionError(
              'Die Datei hat die Virenprüfung nicht bestanden. Bitte hängen Sie eine andere an.',
            );
          }
        }

        // Statuswechsel vor dem Response-Insert. Schließt die Race zum parallelen
        // Kanzlei-Abschluss; ein fehlgeschlagener Folge-Insert rollt ihn mit
        // derselben Transaktion wieder zurück. Fehlt das verknüpfte Formular noch,
        // bleibt die Anforderung offen (REQ-LIFECYCLE-001).
        const outcome = await acceptClientResponseTx(tx, { tenantId, clientId, requestId });
        if (outcome === 'CLOSED') {
          throw new ActionError('Diese Anforderung ist bereits abgeschlossen.');
        }

        const resp = await tx.requestResponse.create({
          data: {
            requestId,
            authorType: 'CLIENT_CONTACT',
            authorId: contactId,
            message,
            documentId: documentId || null,
          },
          select: { id: true },
        });

        await notifyClientResponseTx(tx, {
          tenantId,
          clientId,
          requestId,
          event: 'Mandant hat geantwortet',
          body: message,
        });

        await audit(tx, g, {
          action: 'request.response',
          resourceType: 'request_response',
          resourceId: resp.id,
          after: { requestId, length: message.length, documentId: documentId || null },
        });
        return outcome === 'ANSWERED';
      });

      if (answered) {
        await meldePortalEreignis(ctx, { art: 'anforderung-beantwortet', requestId });
      }
      revalidatePath(`/portal/requests/${requestId}`);
    },
    revalidate: '/portal/requests',
  });
}
