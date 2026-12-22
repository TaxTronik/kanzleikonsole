import { randomBytes, randomInt } from 'node:crypto';
import { sendTemplateMail } from '@/server/mail/dispatch';
import { env, portalBaseUrl } from '@taxtronik/config';
import { prismaOwner } from '@/server/db/prisma-owner';
import { evidenceService } from '@/server/container';
import { withTenantContext } from '@taxtronik/db';
import type { LoginLinkDelivery } from '@/lib/login-link-delivery';
import { safeReturnTo } from '@/lib/return-to';
import { NUR_PERSONAL } from '@taxtronik/db/staff-client-access';
import { notifyMany } from '@/server/notifications/service';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import { log } from '@/server/logger';
import { fireAndForget } from '@/server/util/fire-and-forget';
import { checkRateLimit, emailRateLimitKey, type RateLimitConfig } from '@/server/rate-limit';
import { filterStaffAccessClientTx } from '@/server/auth/rbac';
import { findEligiblePortalProfilesByEmail, type PortalProfileOption } from './portal-profiles';
import { hashToken } from './token-hash';

const MAGIC_LINK_TTL_MINUTES = 30;

function generateRawToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Zufälliges Antwortfenster (250–500 ms) der Magic-Link-Anforderung. Es
 * beginnt beim Aufruf; wer es am Anfang startet und vor jeder Rückgabe
 * abwartet, antwortet in allen Zweigen nach derselben Zeit.
 */
export function antiTimingDelay(): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, 250 + randomInt(0, 250)));
}

/**
 * Stellt einen Link aus und versendet ihn. SMTP-Fehler werden hier behandelt
 * (Log, Token-Invalidierung, Notification an die Kanzlei) und als `false`
 * gemeldet; geworfen wird nur, was vor dem Versand scheitert.
 */
async function sendMagicLink(input: {
  tenantId: string;
  tenantName: string;
  recipient: PortalProfileOption;
  contactId: string | null;
  profileCount: number;
  returnTo?: string;
}): Promise<boolean> {
  const { tenantId, tenantName, recipient, contactId, profileCount, returnTo } = input;
  const rawToken = generateRawToken();
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + MAGIC_LINK_TTL_MINUTES * 60 * 1000);

  await prismaOwner.magicLink.create({
    data: {
      tenantId,
      contactId,
      email: recipient.email,
      tokenHash,
      expiresAt,
    },
  });

  // returnTo (Deeplink vor dem Login, z. B. Anforderungs-Detail) wird an die
  // Verify-URL angehängt; die Verify-Seite und confirmMagicLinkAction erden
  // den Wert erneut über safeReturnTo (nur /portal/…-Pfade).
  const returnToSuffix = returnTo
    ? `&returnTo=${encodeURIComponent(safeReturnTo('portal', returnTo))}`
    : '';
  const link = `${portalBaseUrl}/portal/login/verify?token=${encodeURIComponent(rawToken)}${returnToSuffix}`;

  if (env.NODE_ENV !== 'production') {
    log.info(
      {
        email: recipient.email,
        contactId,
        clientId: contactId ? recipient.clientId : null,
        profileCount,
        devSignInUrl: link,
        expiresMinutes: MAGIC_LINK_TTL_MINUTES,
      },
      'magic-link (DEV) - direkt einloggen ueber den Link',
    );
  }

  try {
    const mailResult = await sendTemplateMail({
      tenantId,
      slug: 'magic-link',
      to: recipient.email,
      subjectSuffix: profileCount > 1 ? `${profileCount} Mandantenprofile` : recipient.clientName,
      vars: {
        contact: { fullName: recipient.contactName, email: recipient.email },
        tenant: { name: tenantName },
        client: {
          name:
            profileCount > 1 ? `${profileCount} verfügbare Mandantenprofile` : recipient.clientName,
        },
        profileCount,
        link,
        expiresMinutes: MAGIC_LINK_TTL_MINUTES,
      },
      fallback: {
        subject: 'Ihr Login-Link zum Mandantenportal',
        bodyMd:
          profileCount > 1
            ? 'Hallo {{contact.fullName}},\n\nüber den folgenden Link wählen Sie aus, welches Ihrer {{profileCount}} Mandantenprofile Sie öffnen möchten:\n\n{{link}}\n\nDer Link ist {{expiresMinutes}} Minuten gültig und kann nur einmal verwendet werden.\n\nMit freundlichen Grüßen\n{{tenant.name}}'
            : 'Hallo {{contact.fullName}},\n\nüber den folgenden Link können Sie sich in das Mandantenportal für {{client.name}} einloggen:\n\n{{link}}\n\nDer Link ist {{expiresMinutes}} Minuten gültig und kann nur einmal verwendet werden.\n\nMit freundlichen Grüßen\n{{tenant.name}}',
      },
    });
    if (!mailResult.ok) {
      throw new Error('template mail returned ok=false');
    }
    try {
      await withTenantContext({ tenantId, actorId: null, actorType: 'SYSTEM' }, (tx) =>
        resolveNotificationsTx(tx, {
          tenantId,
          resources: [{ resourceType: 'client_contact', resourceId: recipient.contactId }],
          kinds: ['SYSTEM_MAIL_FAILED'],
        }),
      );
    } catch (resolveErr) {
      // Der Login-Link wurde erfolgreich versendet; ein reines Glocken-
      // Housekeeping darf den gültigen Token nicht nachträglich invalidieren.
      log.warn(
        { err: (resolveErr as Error).message, contactId: recipient.contactId },
        'magic-link: alte Mailfehler-Notification konnte nicht geschlossen werden',
      );
    }
    return true;
  } catch (e) {
    log[env.NODE_ENV === 'production' ? 'error' : 'warn'](
      {
        err: (e as Error).message,
        contactId: recipient.contactId,
        clientId: recipient.clientId,
      },
      'magic-link: SMTP-Versand fehlgeschlagen - Token wird invalidiert',
    );
    if (env.NODE_ENV === 'production') {
      try {
        await prismaOwner.magicLink.deleteMany({
          where: { tokenHash, consumedAt: null },
        });
      } catch (deleteErr) {
        log.error(
          {
            err: (deleteErr as Error).message,
            contactId: recipient.contactId,
            clientId: recipient.clientId,
          },
          'magic-link: Token nach SMTP-Fehler konnte nicht invalidiert werden',
        );
      }
    }
    try {
      await withTenantContext({ tenantId, actorId: null, actorType: 'SYSTEM' }, async (tx) => {
        // Empfänger nur Personen der Kanzlei, nie Prüferkonten (NUR_PERSONAL, F6).
        const activeStaff = await tx.staffUser.findMany({
          where: { tenantId, active: true, ...NUR_PERSONAL },
          select: { id: true },
        });
        const allowedStaff = await filterStaffAccessClientTx(
          tx,
          tenantId,
          activeStaff.map((staff) => staff.id),
          recipient.clientId,
        );
        if (allowedStaff.size === 0) {
          log.warn(
            { contactId: recipient.contactId, clientId: recipient.clientId },
            'magic-link: kein zugriffsberechtigter Empfaenger fuer SMTP-Fehler-Notification',
          );
          return;
        }
        await notifyMany(tx, [...allowedStaff], {
          tenantId,
          kind: 'SYSTEM_MAIL_FAILED',
          title: 'Login-Link konnte nicht versendet werden',
          body: `Der Magic-Link für ${recipient.contactName} (${recipient.clientName}) wurde nicht zugestellt (SMTP-Fehler). Bitte Mailserver prüfen oder den Link erneut senden.`,
          href: `/staff/clients/${recipient.clientId}`,
          resourceType: 'client_contact',
          resourceId: recipient.contactId,
        });
      });
    } catch (notifyErr) {
      log.error(
        {
          err: (notifyErr as Error).message,
          contactId: recipient.contactId,
          clientId: recipient.clientId,
        },
        'magic-link: Notification ueber SMTP-Fehler konnte nicht angelegt werden',
      );
    }
    return false;
  }
}

/** Höchstens ein Link je Adresse und Minute, gemeinsam für Portal und Kanzlei. */
function checkIssueLimit(tenantId: string, emailKey: string) {
  // S-03: Redis-Schlüssel nur mit HMAC der Adresse, nie mit der Adresse selbst.
  return checkRateLimit(`magic-link-issue:${tenantId}:${emailRateLimitKey(emailKey)}`, {
    max: 1,
    windowSec: 60,
  });
}

/**
 * Login-Link, den die Kanzlei für genau einen bekannten Ansprechpartner
 * anfordert. Wartet den Versand ab und nennt den Ausgang. Der Aufrufer hat den
 * Zugriff auf den Mandanten geprüft; für den öffentlichen Login gilt
 * `requestMagicLink` mit seiner einheitlichen Antwort.
 */
export async function sendMagicLinkToContact(input: {
  tenantId: string;
  contactId: string;
  email: string;
}): Promise<LoginLinkDelivery> {
  const emailKey = input.email.toLowerCase();
  const [tenant, profiles] = await Promise.all([
    prismaOwner.tenant.findUnique({ where: { id: input.tenantId } }),
    findEligiblePortalProfilesByEmail({ tenantId: input.tenantId, email: emailKey }),
  ]);
  const recipient = profiles.find((profile) => profile.contactId === input.contactId);
  if (!tenant || !recipient) return 'not_eligible';

  if (!(await checkIssueLimit(input.tenantId, emailKey)).ok) return 'rate_limited';

  try {
    const sent = await sendMagicLink({
      tenantId: input.tenantId,
      tenantName: tenant.name,
      recipient,
      contactId: recipient.contactId,
      profileCount: 1,
    });
    return sent ? 'sent' : 'failed';
  } catch (err) {
    log.error(
      { err: (err as Error).message, tenantId: input.tenantId, contactId: recipient.contactId },
      'magic-link: Link konnte nicht ausgestellt werden - keine Mail versendet',
    );
    return 'failed';
  }
}

/**
 * Oeffentlicher Portal-Login: erzeugt genau einen E-Mail-gebundenen Link; nach
 * dem Klick waehlt der Nutzer explizit eines seiner aktiven Mandantenprofile
 * aus. Die Antwort ist in jedem Zweig gleich (Anti-Enumeration). Die Kanzlei
 * verwendet `sendMagicLinkToContact`.
 */
export async function requestMagicLink(input: {
  tenantId: string;
  email: string;
  /** Optionaler /portal/…-Deeplink, auf dem der Nutzer nach dem Login landet. */
  returnTo?: string;
  /**
   * S-03: globale Versandobergrenze (Self-Service ohne Client-IP). Zählt nur
   * Mails, die tatsächlich versendet würden; bei Überschreitung dieselbe
   * Antwort samt Verzögerung wie für unbekannte Adressen.
   */
  mailCeiling?: RateLimitConfig;
}): Promise<{ ok: boolean }> {
  const emailKey = input.email.toLowerCase();
  // Anti-Enumeration: Das Antwortfenster läuft für alle Zweige ab hier und
  // wird vor jeder Rückgabe abgewartet. Die Antwortzeit hängt so weder von
  // den Lookups noch vom Versand ab.
  const responseDelay = antiTimingDelay();

  const rl = await checkIssueLimit(input.tenantId, emailKey);
  if (!rl.ok) {
    await responseDelay;
    return { ok: true };
  }

  const tenant = await prismaOwner.tenant.findUnique({ where: { id: input.tenantId } });
  if (!tenant) {
    await responseDelay;
    return { ok: true };
  }

  const profiles = await findEligiblePortalProfilesByEmail({
    tenantId: input.tenantId,
    email: emailKey,
  });
  if (profiles.length === 0) {
    await responseDelay;
    return { ok: true };
  }

  if (input.mailCeiling) {
    const ceiling = await checkRateLimit('magic-link-mail:global', input.mailCeiling);
    if (!ceiling.ok) {
      log.warn(
        { tenantId: input.tenantId, retryAfter: ceiling.retryAfter },
        'magic-link: globale Versandobergrenze ohne Client-IP erreicht - Mail nicht versendet',
      );
      await responseDelay;
      return { ok: true };
    }
  }

  // Der Versand startet vor der Antwort (kein Token ohne Versandversuch), wird
  // aber nicht abgewartet: Die SMTP-Laufzeit fiele sonst nur für existierende
  // Kontakte an und verriete sie über die Antwortzeit. SMTP-Fehler behandelt
  // sendMagicLink selbst (Log, Token-Invalidierung, Kanzlei-Notification);
  // hier landet nur, was davor scheitert (Token nicht gespeichert).
  const delivery = sendMagicLink({
    tenantId: input.tenantId,
    tenantName: tenant.name,
    recipient: profiles[0]!,
    contactId: null,
    profileCount: profiles.length,
    returnTo: input.returnTo,
  });
  delivery.catch((err: unknown) => {
    log.error(
      { err: (err as Error).message, tenantId: input.tenantId },
      'magic-link: Link konnte nicht ausgestellt werden - keine Mail versendet',
    );
  });

  await responseDelay;
  return { ok: true };
}

type UsableMagicLink = {
  id: string;
  tenantId: string;
  email: string;
  contactId: string | null;
};

async function findUsableMagicLink(rawToken: string): Promise<UsableMagicLink | null> {
  if (!rawToken || rawToken.length < 16) return null;
  const link = await prismaOwner.magicLink.findFirst({
    where: { tokenHash: hashToken(rawToken) },
  });
  if (!link || link.consumedAt || link.expiresAt < new Date()) return null;
  return link;
}

async function profilesForLink(link: UsableMagicLink): Promise<PortalProfileOption[]> {
  const profiles = await findEligiblePortalProfilesByEmail({
    tenantId: link.tenantId,
    email: link.email,
  });
  return link.contactId
    ? profiles.filter((profile) => profile.contactId === link.contactId)
    : profiles;
}

export interface MagicLinkInspection {
  profiles: PortalProfileOption[];
}

/** Liest die sichere Profilauswahl, ohne den Einmal-Link zu konsumieren. */
export async function inspectMagicLink(rawToken: string): Promise<MagicLinkInspection | null> {
  const link = await findUsableMagicLink(rawToken);
  if (!link) return null;
  const profiles = await profilesForLink(link);
  return profiles.length > 0 ? { profiles } : null;
}

/**
 * Verifiziert einen Magic-Link-Token und gibt den gebundenen ClientContact
 * zurueck. Bei E-Mail-Links mit mehreren Profilen ist die explizite contactId
 * zwingend. Kontaktgebundene Staff-Links koennen nie auf ein anderes Profil
 * umgebogen werden.
 */
export async function verifyMagicLink(
  rawToken: string,
  selectedContactId?: string,
): Promise<{
  contact: { id: string; tenantId: string; clientId: string; email: string; fullName: string };
} | null> {
  const link = await findUsableMagicLink(rawToken);
  if (!link) return null;
  if (link.contactId && selectedContactId && selectedContactId !== link.contactId) return null;

  const profiles = await profilesForLink(link);
  const contactId =
    link.contactId ?? selectedContactId ?? (profiles.length === 1 ? profiles[0]!.contactId : null);
  if (!contactId) return null;
  const contact = profiles.find((profile) => profile.contactId === contactId);
  if (!contact) return null;

  const claimed = await prismaOwner.$transaction(async (tx) => {
    const claim = await tx.magicLink.updateMany({
      where: { id: link.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (claim.count !== 1) return false;
    await evidenceService.record(tx, {
      tenantId: link.tenantId,
      actorType: 'CLIENT_CONTACT',
      actorId: contact.contactId,
      action: 'auth.magic_link.consume',
      resourceType: 'client_contact',
      resourceId: contact.contactId,
      after: { email: contact.email },
    });
    return true;
  });
  if (!claimed) return null;

  // F-05: lastLoginAt belegt die benutzte Login-Adresse, blockiert den Login
  // aber nicht. Ein Fehler beim Schreiben gehört ins Log statt verschluckt.
  fireAndForget(
    'portal-login: lastLoginAt',
    prismaOwner.clientContact.update({
      where: { id: contact.contactId },
      data: { lastLoginAt: new Date() },
    }),
  );

  return {
    contact: {
      id: contact.contactId,
      tenantId: link.tenantId,
      clientId: contact.clientId,
      email: contact.email,
      fullName: contact.contactName,
    },
  };
}
