import { withSystemContext } from '@taxtronik/db';
import { MANDANT_PORTAL_OFFEN } from '@taxtronik/db/portal-zugang';
import { readModules } from '@/server/settings/modules';
import { evidenceService } from '@/server/container';
import { emitN8nEvent } from '@/server/n8n/emit';
import { acceptClientResponseTx, notifyClientResponseTx } from '@/server/requests/client-response';
import { receiveTenantResearchResult } from '@/server/risk';
import { tageUeberfaellig, ueberfaelligVor } from '@/server/requests/ueberfaellig';
import {
  claimN8nCallbackReceipt,
  N8N_CALLBACK_OPERATIONS,
  type N8nCallbackReceiptKey,
} from '@/server/n8n/callback-receipts';

// S-01: Die Callback-Operationen laufen nach der Credential-Prüfung mit dem
// authentifizierten Tenant. Sie lesen und schreiben über die App-Rolle im
// SYSTEM-Kontext dieses Tenants (withSystemContext, RLS), nicht über den
// Owner-Client.

export async function getOverdueRequestsForTenant(tenantId: string, now = new Date()) {
  const rows = await withSystemContext(tenantId, (tx) =>
    tx.request.findMany({
      where: {
        tenantId,
        status: { in: ['OPEN', 'IN_PROGRESS'] },
        dueAt: { not: null, lt: ueberfaelligVor(now) },
        // CLIENT-MANDATE-LIFECYCLE-001: keine Erinnerung nach dem Mandatsende,
        // ohne Freischaltung oder nach der Anonymisierung.
        client: MANDANT_PORTAL_OFFEN,
      },
      include: {
        client: {
          include: {
            contacts: {
              where: { active: true, notificationsEnabled: true, email: { not: '' } },
              take: 1,
              orderBy: { fullName: 'asc' },
            },
          },
        },
      },
    }),
  );

  const requests = rows
    .filter((row) => row.client.contacts.length > 0)
    .map((row) => {
      const contact = row.client.contacts[0]!;
      return {
        id: row.id,
        tenantId: row.tenantId,
        clientName: row.client.name,
        contactEmail: contact.email,
        contactName: contact.fullName,
        signerEmail: contact.email,
        title: row.title,
        dueAt: row.dueAt,
        daysOverdue: tageUeberfaellig(row.dueAt as Date, now),
      };
    });

  return { count: requests.length, requests };
}

export async function getExpiringGwgChecks(tenantId: string, withinDays: number, now = new Date()) {
  const cutoff = new Date(now.getTime() + withinDays * 24 * 60 * 60 * 1000);
  const checks = await withSystemContext(tenantId, (tx) =>
    tx.gwgCheck.findMany({
      where: {
        tenantId,
        status: 'VERIFIED',
        destroyedAt: null,
        validUntil: { not: null, lte: cutoff },
        // Beendete und anonymisierte Mandate laufen ohne Erinnerung aus.
        client: { mandateEndedAt: null, anonymizedAt: null },
      },
      include: { client: { select: { name: true } } },
      orderBy: { validUntil: 'asc' },
    }),
  );

  return {
    count: checks.length,
    checks: checks.map((check) => ({
      id: check.id,
      tenantId: check.tenantId,
      clientId: check.clientId,
      clientName: check.client.name,
      validUntil: check.validUntil,
      riskLevel: check.riskLevel,
    })),
  };
}

export async function getRequestDetailForTenant(tenantId: string, id: string) {
  const request = await withSystemContext(tenantId, (tx) =>
    tx.request.findFirst({
      where: { id, tenantId },
      include: {
        client: {
          include: {
            contacts: {
              // Mailziele nur bei laufendem Mandat, wie beim direkten Versand.
              where: {
                active: true,
                notificationsEnabled: true,
                email: { not: '' },
                client: MANDANT_PORTAL_OFFEN,
              },
              orderBy: { fullName: 'asc' },
            },
          },
        },
      },
    }),
  );
  if (!request) return null;

  const notifiableContacts = request.client.contacts.map((candidate) => ({
    id: candidate.id,
    fullName: candidate.fullName,
    email: candidate.email,
  }));

  return {
    id: request.id,
    tenantId: request.tenantId,
    title: request.title,
    description: request.description,
    priority: request.priority,
    status: request.status,
    dueAt: request.dueAt,
    clientName: request.client.name,
    notifiableContacts,
  };
}

export interface InboundRequestEmailInput {
  requestId: string;
  fromEmail: string;
  message: string;
}

class InboundRequestEmailRejected extends Error {
  constructor(
    readonly result:
      | { status: 404; error: 'request_not_found_or_closed' }
      | { status: 422; error: 'unknown_sender' | 'personal_request_portal_only' },
  ) {
    super(result.error);
    this.name = 'InboundRequestEmailRejected';
  }
}

export async function handleInboundRequestEmail(
  tenantId: string,
  input: InboundRequestEmailInput,
  callbackReceipt?: N8nCallbackReceiptKey,
): Promise<
  | { status: 200; duplicate: boolean }
  | { status: 403; error: 'inbound_mail_disabled' }
  | { status: 404; error: 'request_not_found_or_closed' }
  | { status: 422; error: 'unknown_sender' | 'personal_request_portal_only' }
> {
  const modules = await readModules({ tenantId, actorId: null, actorType: 'SYSTEM' });
  if (!modules.inboundMail) {
    return { status: 403, error: 'inbound_mail_disabled' };
  }

  try {
    const { duplicate, answered } = await withSystemContext(tenantId, async (tx) => {
      // Der Receipt-Claim steht vor jeder fachlichen Mutation. Wird die
      // Anforderung unten als geschlossen/ungueltig erkannt, sorgt der Throw
      // dafuer, dass auch dieser Claim mit derselben Transaktion zurueckrollt.
      // Ein bereits erfolgreich verarbeiteter Retry bleibt dagegen auch nach
      // dem Statuswechsel auf RESPONDED idempotent mit HTTP 200 bestaetigbar.
      if (callbackReceipt) {
        const receipt = await claimN8nCallbackReceipt(tx, {
          ...callbackReceipt,
          tenantId,
          operation: N8N_CALLBACK_OPERATIONS.inboundMail,
        });
        if (receipt.duplicate) return { duplicate: true, answered: false };
      }

      const request = await tx.request.findFirst({
        where: {
          id: input.requestId,
          tenantId,
          status: { in: ['OPEN', 'IN_PROGRESS'] },
        },
        select: { id: true, clientId: true },
      });
      if (!request) {
        throw new InboundRequestEmailRejected({
          status: 404,
          error: 'request_not_found_or_closed',
        });
      }

      const normalizedEmail = input.fromEmail.toLowerCase();
      const contact = await tx.clientContact.findFirst({
        where: { clientId: request.clientId, email: normalizedEmail, active: true },
        select: { id: true },
      });
      if (!contact) {
        throw new InboundRequestEmailRejected({ status: 422, error: 'unknown_sender' });
      }

      // CLIENT-FEEDBACK-001 / TAX-NOTICE-DECISION-001: Eine persoenliche Anfrage
      // beantwortet nur die eingeladene Person nach der Anmeldung im Portal. Eine
      // Absenderadresse belegt diese Bindung nicht.
      const [personal] = await tx.$queryRaw<
        Array<{ managed: boolean }>
      >`SELECT app.interaction_request(${input.requestId}::uuid) AS managed`;
      if (personal?.managed) {
        throw new InboundRequestEmailRejected({
          status: 422,
          error: 'personal_request_portal_only',
        });
      }

      // Derselbe Statuswechsel wie im Portal: zwei parallele Kanaele koennen
      // nicht beide eine mandantenseitige Erstantwort anlegen. Nach RESPONDED
      // bleiben nur die getrennten kanzleiinternen Kommentare zulaessig.
      const outcome = await acceptClientResponseTx(tx, {
        tenantId,
        clientId: request.clientId,
        requestId: input.requestId,
      });
      if (outcome === 'CLOSED') {
        throw new InboundRequestEmailRejected({
          status: 404,
          error: 'request_not_found_or_closed',
        });
      }

      await tx.requestResponse.create({
        data: {
          requestId: input.requestId,
          authorType: 'CLIENT_CONTACT',
          authorId: contact.id,
          message: input.message,
        },
      });

      await notifyClientResponseTx(tx, {
        tenantId,
        clientId: request.clientId,
        requestId: input.requestId,
        event: 'Antwort per E-Mail',
        body: input.message,
      });

      await evidenceService.record(tx, {
        tenantId,
        actorType: 'CLIENT_CONTACT',
        actorId: contact.id,
        action: 'request.response.inbound_mail',
        resourceType: 'request',
        resourceId: input.requestId,
        after: { via: 'inbound_mail', fromEmail: normalizedEmail },
      });

      return { duplicate: false, answered: outcome === 'ANSWERED' };
    });
    // Wie im Portal erst nach dem Commit; ein Retry loest nichts erneut aus.
    if (answered) {
      await emitN8nEvent(
        'request.responded',
        { tenantId, requestId: input.requestId, by: 'CLIENT_CONTACT' },
        { tenantId },
      );
    }
    return { status: 200, duplicate };
  } catch (error) {
    if (error instanceof InboundRequestEmailRejected) return error.result;
    throw error;
  }
}

export interface N8nResearchResultInput {
  researchRequestId?: string;
  title?: string;
  body: string;
  source?: string;
}

/** Bindet die opake Korrelations-ID an den authentifizierten Tenant: eine
 * unbekannte oder tenantfremde ID ist nicht zuordenbar (`null`). */
export async function receiveResearchResultForTenant(
  tenantId: string,
  input: N8nResearchResultInput,
  callbackReceipt?: N8nCallbackReceiptKey,
) {
  return receiveTenantResearchResult(
    tenantId,
    input,
    callbackReceipt
      ? {
          ...callbackReceipt,
          tenantId,
          operation: N8N_CALLBACK_OPERATIONS.researchResult,
        }
      : undefined,
  );
}
