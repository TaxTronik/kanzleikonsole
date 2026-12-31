import { withTenantContext, type TenantContext } from '@taxtronik/db';
import type { LoginLinkDelivery } from '@/lib/login-link-delivery';
import { workerIsActive } from '@/server/jobs/worker-aktiv';
import { kickJob } from '@/server/mail/kick';
import { log } from '@/server/logger';

/** So lange wartet die Kanzlei auf den Versand; ein Mailserver darf bis zu 20 s schweigen. */
const WAIT_MS = 20_000;
const POLL_MS = 250;

const DELIVERY_BY_STATUS: Record<string, LoginLinkDelivery> = {
  SENT: 'sent',
  FAILED: 'failed',
  NOT_ELIGIBLE: 'not_eligible',
};

async function waitForDelivery(ctx: TenantContext, requestId: string): Promise<LoginLinkDelivery> {
  if (!(await workerIsActive())) return 'pending';
  for (const until = Date.now() + WAIT_MS; Date.now() < until;) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    const [row] = await withTenantContext(
      ctx,
      (tx) => tx.$queryRaw<{ status: string | null }[]>`
        SELECT app.login_link_request_status(${requestId}::uuid) AS status`,
    );
    const delivery = DELIVERY_BY_STATUS[row?.status ?? ''];
    if (delivery) return delivery;
  }
  return 'pending';
}

/**
 * Login-Link, den die Kanzlei für genau einen Ansprechpartner anfordert. Geht denselben Weg
 * wie die Anforderung im Portal und teilt deren Grenze je Adresse; anders als dort nennt die
 * Antwort den Ausgang. Den Zugriff auf den Mandanten prüft auch die Datenbank.
 */
export async function sendLoginLinkToContact(
  ctx: TenantContext,
  contactId: string,
): Promise<LoginLinkDelivery> {
  try {
    const [order] = await withTenantContext(
      ctx,
      (tx) => tx.$queryRaw<{ outcome: string; requestId: string | null }[]>`
        SELECT outcome, request_id::text AS "requestId"
          FROM app.login_link_request_for_contact(${contactId}::uuid)`,
    );
    if (order?.outcome === 'NOT_ELIGIBLE') return 'not_eligible';
    if (!order?.requestId) return 'rate_limited';
    kickJob('loginLinkDeliver');
    return await waitForDelivery(ctx, order.requestId);
  } catch (err) {
    log.error(
      { err: (err as Error).message, tenantId: ctx.tenantId, contactId },
      'login-link: Auftrag nicht abgelegt oder Ausgang nicht lesbar',
    );
    return 'failed';
  }
}
