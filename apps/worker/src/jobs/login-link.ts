// =============================================================================
// Anmeldelinks: Kern des Jobs login-link-deliver.
// Fachkatalog: ACCESS-TENANT-RLS-001, ACCESS-NOTIFICATION-RECIPIENT-001
//
// Portal und Kanzlei legen je Adresse einen Auftrag ab (login_link_request). Erst hier
// entscheidet sich, ob es zu der Adresse einen offenen Zugang gibt; hier entsteht der Token,
// und nur sein Hash wird gespeichert. Der Klartext steht allein in der E-Mail.
//
//   Anspruch   Aufträge aller Kanzleien, einzeln und mit SKIP LOCKED, damit ein
//              hängender Mailserver nur einen Lauf aufhält. SENDING ohne Ergebnis wird
//              nach fünf Minuten erneut versucht: Ein zweiter Link schadet nicht.
//   Verfall    Eine Anforderung aus dem Portal gilt 15 Minuten; danach rechnet niemand
//              mehr mit der E-Mail. Aufträge der Kanzlei verfallen nicht.
//   Löschen    Erledigte Aufträge nach einer Minute, dem Zeitraum der Grenze je Adresse.
//              Unbekannte Adressen bleiben so nicht liegen.
//
// S-01: Aufträge und Links schreibt nur der Owner-Client, immer mit der Kanzlei des Auftrags:
// Die App-Rolle, die auch die Kanzleioberfläche nutzt, darf keine Links ausstellen. Alles
// Weitere liest und schreibt die App-Rolle im Systemkontext der Kanzlei (RLS).
// =============================================================================

import { randomBytes } from 'node:crypto';
import { portalBaseUrl } from '@taxtronik/config';
import { hashToken } from '@taxtronik/crypto/token-hash';
import { withSystemContext } from '@taxtronik/db';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import { MANDANT_PORTAL_OFFEN } from '@taxtronik/db/portal-zugang';
import { filterStaffAccessClientTx, NUR_PERSONAL } from '@taxtronik/db/staff-client-access';
import { mailFehlerFelder } from '@taxtronik/mail/mail-fehler';
import { log } from '../logger';
import { sendTemplateMail } from '../mail';
import { notify } from '../notify';
import { prismaOwner } from '../prisma-owner';
import type { TenantRun } from '../tenant-run';

const MAGIC_LINK_TTL_MINUTES = 30;
/** Höchstens so viele Anmeldelinks je 15 Minuten an Anfragen ohne Client-IP (S-03). */
export const MAIL_CEILING_WITHOUT_IP = 100;
const MINUTE_MS = 60_000;

interface Request {
  id: string;
  tenantId: string;
  email: string;
  contactId: string | null;
  returnTo: string | null;
  withoutIp: boolean;
  startedAt: Date;
}

interface Profile {
  id: string;
  clientId: string;
  fullName: string;
  email: string;
  client: { name: string };
}

type Outcome = 'SENT' | 'NOT_ELIGIBLE' | 'FAILED';

/** Nächster offener Auftrag, für andere Läufe gesperrt. */
async function claimRequest(): Promise<Request | null> {
  const [row] = await prismaOwner.$queryRaw<Request[]>`
    UPDATE login_link_request
       SET status = 'SENDING', started_at = clock_timestamp()
     WHERE id = (
       SELECT id FROM login_link_request
        WHERE (status = 'QUEUED'
               OR (status = 'SENDING' AND started_at <= clock_timestamp() - interval '5 minutes'))
          AND (contact_id IS NOT NULL OR created_at > clock_timestamp() - interval '15 minutes')
        ORDER BY created_at, id
        LIMIT 1
          FOR UPDATE SKIP LOCKED
     )
    RETURNING id::text AS "id", tenant_id::text AS "tenantId", email::text AS "email",
              contact_id::text AS "contactId", return_to AS "returnTo",
              without_ip AS "withoutIp", started_at AS "startedAt"`;
  return row ?? null;
}

/** Löscht erledigte Aufträge und verfallene Anforderungen aus dem Portal. */
async function deleteOldRequests(): Promise<void> {
  const done = await prismaOwner.$executeRaw`
    DELETE FROM login_link_request
     WHERE status IN ('SENT', 'NOT_ELIGIBLE', 'FAILED')
       AND created_at <= clock_timestamp() - interval '60 seconds'`;
  const expired = await prismaOwner.$executeRaw`
    DELETE FROM login_link_request
     WHERE contact_id IS NULL
       AND created_at <= clock_timestamp() - interval '15 minutes'
       AND (status = 'QUEUED' OR started_at <= clock_timestamp() - interval '5 minutes')`;
  if (expired > 0) {
    log.warn({ expired, done }, 'login-link: Anforderungen ohne Versand verfallen');
  }
}

async function finishRequest(request: Request, status: Outcome): Promise<void> {
  // Der eigene Anspruch: Nach fünf Minuten kann ein anderer Lauf den Auftrag haben.
  await prismaOwner.loginLinkRequest.updateMany({
    where: {
      id: request.id,
      tenantId: request.tenantId,
      status: 'SENDING',
      startedAt: request.startedAt,
    },
    data: { status },
  });
}

async function ceilingReached(): Promise<boolean> {
  const issued = await prismaOwner.magicLink.count({
    where: { contactId: null, createdAt: { gt: new Date(Date.now() - 15 * MINUTE_MS) } },
  });
  return issued >= MAIL_CEILING_WITHOUT_IP;
}

function loginLink(rawToken: string, returnTo: string | null): string {
  // Das Rücksprungziel hat das Portal schon geprüft; die Seite prüft es erneut.
  const suffix = returnTo ? `&returnTo=${encodeURIComponent(returnTo)}` : '';
  return `${portalBaseUrl}/portal/login/verify?token=${encodeURIComponent(rawToken)}${suffix}`;
}

async function sendLoginLinkMail(input: {
  tenantId: string;
  tenantName: string;
  recipient: Profile;
  profileCount: number;
  link: string;
}): Promise<boolean> {
  const { tenantId, tenantName, recipient, profileCount, link } = input;
  const several = profileCount > 1;
  const result = await sendTemplateMail({
    tenantId,
    slug: 'magic-link',
    to: recipient.email,
    subjectSuffix: several ? `${profileCount} Mandantenprofile` : recipient.client.name,
    vars: {
      contact: { fullName: recipient.fullName, email: recipient.email },
      tenant: { name: tenantName },
      client: {
        name: several ? `${profileCount} verfügbare Mandantenprofile` : recipient.client.name,
      },
      profileCount,
      link,
      expiresMinutes: MAGIC_LINK_TTL_MINUTES,
    },
    fallback: {
      subject: 'Ihr Login-Link zum Mandantenportal',
      bodyMd: several
        ? 'Hallo {{contact.fullName}},\n\nüber den folgenden Link wählen Sie aus, welches Ihrer {{profileCount}} Mandantenprofile Sie öffnen möchten:\n\n{{link}}\n\nDer Link ist {{expiresMinutes}} Minuten gültig und kann nur einmal verwendet werden.\n\nMit freundlichen Grüßen\n{{tenant.name}}'
        : 'Hallo {{contact.fullName}},\n\nüber den folgenden Link können Sie sich in das Mandantenportal für {{client.name}} einloggen:\n\n{{link}}\n\nDer Link ist {{expiresMinutes}} Minuten gültig und kann nur einmal verwendet werden.\n\nMit freundlichen Grüßen\n{{tenant.name}}',
    },
  });
  return result.ok;
}

/** Ein nicht versendeter Token bleibt nicht gültig. */
async function discardToken(tenantId: string, tokenHash: string): Promise<void> {
  await prismaOwner.magicLink.deleteMany({ where: { tenantId, tokenHash, consumedAt: null } });
}

/** Hinweis an die Personen der Kanzlei mit Zugriff auf den Mandanten, nie an Prüferkonten. */
async function notifyStaffOfFailure(tenantId: string, recipient: Profile): Promise<void> {
  await withSystemContext(tenantId, async (tx) => {
    const staff = await tx.staffUser.findMany({
      where: { tenantId, active: true, ...NUR_PERSONAL },
      select: { id: true },
    });
    const allowed = await filterStaffAccessClientTx(
      tx,
      tenantId,
      staff.map((person) => person.id),
      recipient.clientId,
    );
    if (allowed.size === 0) {
      log.warn(
        { contactId: recipient.id, clientId: recipient.clientId },
        'login-link: niemand mit Zugriff für den Hinweis auf den gescheiterten Versand',
      );
      return;
    }
    await notify(
      tx,
      [...allowed].map((staffId) => ({
        tenantId,
        staffId,
        kind: 'SYSTEM_MAIL_FAILED' as const,
        title: 'Login-Link konnte nicht versendet werden',
        body: `Der Magic-Link für ${recipient.fullName} (${recipient.client.name}) wurde nicht zugestellt (SMTP-Fehler). Bitte Mailserver prüfen oder den Link erneut senden.`,
        href: `/staff/clients/${recipient.clientId}`,
        resourceType: 'client_contact',
        resourceId: recipient.id,
      })),
    );
  });
}

/** Nebenarbeit rund um den Versand: Ein Fehler darf dessen Ergebnis nicht ändern. */
async function besideDelivery(work: () => Promise<unknown>, message: string): Promise<void> {
  try {
    await work();
  } catch (error) {
    log.error({ err: (error as Error).message }, message);
  }
}

async function issueAndSend(
  request: Request,
  tenantName: string,
  profiles: Profile[],
): Promise<Outcome> {
  const { tenantId, contactId } = request;
  const recipient = profiles[0]!;
  const rawToken = randomBytes(32).toString('base64url');
  const tokenHash = hashToken(rawToken);
  await prismaOwner.magicLink.create({
    data: {
      tenantId,
      contactId,
      email: recipient.email,
      tokenHash,
      expiresAt: new Date(Date.now() + MAGIC_LINK_TTL_MINUTES * MINUTE_MS),
    },
    select: { id: true },
  });
  const link = loginLink(rawToken, request.returnTo);

  let sent = false;
  try {
    sent = await sendLoginLinkMail({
      tenantId,
      tenantName,
      recipient,
      profileCount: profiles.length,
      link,
    });
  } catch (error) {
    log.warn({ ...mailFehlerFelder(error), contactId: recipient.id }, 'login-link: Mailfehler');
  }
  if (sent) {
    await besideDelivery(
      () =>
        withSystemContext(tenantId, (tx) =>
          resolveNotificationsTx(tx, {
            tenantId,
            resources: [{ resourceType: 'client_contact', resourceId: recipient.id }],
            kinds: ['SYSTEM_MAIL_FAILED'],
          }),
        ),
      'login-link: alter Hinweis auf einen Mailfehler nicht geschlossen',
    );
    return 'SENT';
  }

  log.error(
    { contactId: recipient.id, clientId: recipient.clientId },
    'login-link: Versand fehlgeschlagen',
  );
  await besideDelivery(
    () => discardToken(tenantId, tokenHash),
    'login-link: Token nach Mailfehler nicht entwertet',
  );
  await besideDelivery(
    () => notifyStaffOfFailure(tenantId, recipient),
    'login-link: Hinweis auf den gescheiterten Versand nicht angelegt',
  );
  return 'FAILED';
}

/** Offene Zugänge zu der Adresse; Bedingungen und Reihenfolge wie app.login_link_profiles. */
function readRecipients(request: Request) {
  const { tenantId, email, contactId } = request;
  return withSystemContext(tenantId, async (tx) => ({
    tenant: await tx.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { name: true },
    }),
    profiles: await tx.clientContact.findMany({
      where: {
        tenantId,
        email,
        active: true,
        client: MANDANT_PORTAL_OFFEN,
        ...(contactId ? { id: contactId } : {}),
      },
      select: {
        id: true,
        clientId: true,
        fullName: true,
        email: true,
        client: { select: { name: true } },
      },
      orderBy: [{ client: { name: 'asc' } }, { createdAt: 'asc' }],
    }),
  }));
}

async function deliverRequest(request: Request): Promise<Outcome> {
  const { tenant, profiles } = await readRecipients(request);
  if (profiles.length === 0) return 'NOT_ELIGIBLE';
  if (request.withoutIp && (await ceilingReached())) {
    log.warn(
      { tenantId: request.tenantId },
      'login-link: Obergrenze ohne Client-IP erreicht, E-Mail nicht versendet',
    );
    return 'FAILED';
  }
  return issueAndSend(request, tenant.name, profiles);
}

/**
 * Bearbeitet alle offenen Aufträge. Scheitert einer vor seinem Ergebnis, bleibt er
 * beansprucht und kommt nach fünf Minuten erneut an die Reihe; `run` meldet ihn.
 */
export async function processLoginLinkRequests(run: TenantRun): Promise<Record<Outcome, number>> {
  const counts: Record<Outcome, number> = { SENT: 0, NOT_ELIGIBLE: 0, FAILED: 0 };
  await run.step({ tenantId: null }, deleteOldRequests, 'alte Aufträge nicht gelöscht');
  for (let request = await claimRequest(); request; request = await claimRequest()) {
    const current = request;
    const step = await run.step(
      { tenantId: current.tenantId, requestId: current.id },
      async () => {
        const outcome = await deliverRequest(current);
        await finishRequest(current, outcome);
        return outcome;
      },
      'Anmeldelink nicht versendet',
    );
    if (step.ok) counts[step.value] += 1;
  }
  return counts;
}
