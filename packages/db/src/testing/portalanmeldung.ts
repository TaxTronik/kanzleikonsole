// Anmeldung als taxtronik_portal für Tests, die selbst entscheiden, wer sie wann benutzt.
// Rollen gelten serverweit; die Verbindung geht in die Datenbank des Testprozesses. Ganze
// Suiten schalten mit `testing/portalprozess` oder `testing/zwei-prozesse` um.
// Fachkatalog: ACCESS-TENANT-RLS-001

import type { Prisma } from '@prisma/client';
import { buildAppClient } from '../app-client';
import type { PrismaClient } from '../client';
import { optionalDatabaseUrl, PORTAL_SEARCH_PATH } from '../prisma-adapter';

export const PORTALROLLE = 'taxtronik_portal';

/**
 * Adresse der Datenbank mit der Anmeldung einer Rolle (Testpasswort = Rollenname). Die
 * Portalrolle liest wie im Betrieb über die Sichten im Schema `portal`.
 */
export function rollenUrl(rolle: string, adresse = process.env['DATABASE_URL']): string {
  const url = new URL(optionalDatabaseUrl(adresse));
  url.username = rolle;
  url.password = rolle;
  if (rolle === PORTALROLLE) url.searchParams.set('options', PORTAL_SEARCH_PATH);
  return url.href;
}

/** Geheimnis der Portalsitzung, die ein Test für diesen Kontakt anlegt. */
export const probesitzung = (contactId: string): string => `probe-sitzung-${contactId}`;

/**
 * SQL für `probesitzung`, als Ausdruck über der Kennung oder als INSERT für die genannten
 * Kontakte. Angelegt wird sie mit der Superuser- oder Eigentümerverbindung; anders als
 * app.portal_session_issue fragt der Test nicht nach einem offenen Zugang.
 */
export const probesitzungSql = (contactId: string): string => `('probe-sitzung-' || ${contactId})`;
export const probesitzungenAnlegen = (kontakte: string): string => `
  INSERT INTO public.portal_session (secret_hash, tenant_id, contact_id, origin_contact_id, expires_at)
  SELECT sha256(convert_to(${probesitzungSql('id::text')}, 'UTF8')), tenant_id, id, id,
         now() + interval '1 day'
    FROM public.client_contact WHERE id IN (${kontakte})
  ON CONFLICT (secret_hash) DO NOTHING`;

/**
 * Führt `work` mit einem `portalClient` als dieser Kontakt aus, wie withTenantContext im
 * Portalprozess. `owner` legt die Sitzung an.
 */
export async function alsPortalkontakt<T>(
  portal: PrismaClient,
  owner: Pick<PrismaClient, '$executeRawUnsafe'>,
  contactId: string,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  await owner.$executeRawUnsafe(probesitzungenAnlegen('$1::uuid'), contactId);
  return portal.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.portal_session', ${probesitzung(contactId)}, true)`;
    return work(tx);
  });
}

export const portalClient = (): PrismaClient =>
  buildAppClient({ DATABASE_APP_URL: rollenUrl(PORTALROLLE) });
