import { withEmptyContext } from '@taxtronik/db/tenant-context';
import { isUuid } from '@taxtronik/db/uuid';
import { workerIsActive } from '@/server/jobs/worker-aktiv';
import { kickJob } from '@/server/mail/kick';
import { antiTimingDelay } from './anti-timing';
import { hashToken } from './token-hash';

// Anmeldung per Link im Portal (ACCESS-TENANT-RLS-001). Dieser Prozess kennt weder Konten
// noch Mailserver: Er legt einen Auftrag ab, den der Worker bearbeitet
// (apps/worker/src/jobs/login-link.ts), und löst Links über den Hash ihres Tokens ein.

/**
 * Oeffentlicher Portal-Login: legt den Auftrag für genau einen E-Mail-gebundenen Link ab.
 * Die Datenbank meldet nicht, ob daraus eine Mail wird; Ergebnis und Aufwand sind für jede
 * Adresse gleich (S-09). `delayed` nennt nur, dass gerade kein Worker läuft.
 */
export async function requestMagicLink(input: {
  tenantSlug: string;
  email: string;
  /** Optionaler /portal/…-Deeplink, auf dem der Nutzer nach dem Login landet. */
  returnTo?: string;
  /** S-03: Ohne Client-IP gilt für den Versand eine Obergrenze (Worker). */
  withoutIp: boolean;
}): Promise<{ delayed: boolean }> {
  const responseDelay = antiTimingDelay();
  await withEmptyContext(
    (tx) => tx.$executeRaw`
      SELECT app.portal_login_link_request(
        ${input.tenantSlug}, ${input.email}, ${input.returnTo ?? null}, ${input.withoutIp}
      )`,
  );
  kickJob('loginLinkDeliver');
  const delayed = !(await workerIsActive());
  await responseDelay;
  return { delayed };
}

/** Tokens sind 32 Zufallsbytes in base64url; Kürzeres braucht keine Abfrage. */
const isPlausibleToken = (rawToken: string): boolean => rawToken.length >= 16;

export interface MagicLinkInspection {
  profiles: { contactId: string; contactName: string; clientName: string }[];
}

/** Liest die sichere Profilauswahl, ohne den Einmal-Link zu konsumieren. */
export async function inspectMagicLink(rawToken: string): Promise<MagicLinkInspection | null> {
  if (!isPlausibleToken(rawToken)) return null;
  const profiles = await withEmptyContext(
    (tx) => tx.$queryRaw<MagicLinkInspection['profiles']>`
      SELECT contact_id::text AS "contactId", contact_name AS "contactName",
             client_name AS "clientName"
        FROM app.portal_login_link_profiles(${hashToken(rawToken)})`,
  );
  return profiles.length > 0 ? { profiles } : null;
}

/**
 * Löst einen Magic-Link-Token genau einmal ein und gibt das Geheimnis der Sitzung zurück, die
 * die Datenbank dabei ausstellt; sie schreibt auch den Nachweis. Bei E-Mail-Links mit mehreren
 * Profilen ist die explizite contactId zwingend. Kontaktgebundene Staff-Links koennen nie auf
 * ein anderes Profil umgebogen werden. Ohne Ergebnis bleibt der Link gültig.
 */
export async function verifyMagicLink(
  rawToken: string,
  selectedContactId?: string,
): Promise<string | null> {
  if (!isPlausibleToken(rawToken)) return null;
  if (selectedContactId !== undefined && !isUuid(selectedContactId)) return null;
  const [ergebnis] = await withEmptyContext(
    (tx) => tx.$queryRaw<{ secret: string | null }[]>`
      SELECT app.portal_login_link_redeem(
        ${hashToken(rawToken)}, ${selectedContactId ?? null}::uuid
      ) AS secret`,
  );
  return ergebnis!.secret;
}
