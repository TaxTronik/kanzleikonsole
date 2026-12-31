// =============================================================================
// E2E-Helper: Portal-Login via Magic-Link (MailHog). Den Link versendet der
// Worker der Konsole; ohne laufenden Worker kommt keine Mail an.
// =============================================================================
import { createHash, randomBytes } from 'node:crypto';
import { type Page, type APIRequestContext, expect } from '@playwright/test';
import { portalUrl } from './adressen';
import { expectPageReady, expectServerActionResponse, gotoReady } from './page-ready';
import { psql } from './postgres';
import { flushRedisDb } from './redis';

const MAILHOG_URL = process.env['E2E_MAILHOG_URL'] ?? 'http://127.0.0.1:8025';
const MAGIC_LINK = /https?:\/\/[^\s"'<>]+verify[^\s"'<>]*token=[A-Za-z0-9_-]+/;

export const PORTAL_EMAIL = process.env['E2E_PORTAL_EMAIL'] ?? 'mandant@taxtronik.local';

const sqlText = (value: string) => `'${value.replace(/'/g, "''")}'`;

/** Portal-Anmeldung eingabebereit: Das Formular sendet über React (Server Action). */
export async function openPortalLogin(page: Page): Promise<void> {
  await gotoReady(
    page,
    portalUrl('/portal/login'),
    page.getByRole('button', { name: /Login-Link anfordern/i }),
  );
}

/** Hebt die Grenzen je Adresse (Datenbank) und je IP-Adresse (Redis) auf. */
export async function resetMagicLinkLimits(): Promise<void> {
  if (process.env['E2E_PRESERVE_SHARED_SERVICES'] === 'true') return;
  await flushRedisDb();
  psql(`DELETE FROM login_link_request WHERE email = ${sqlText(PORTAL_EMAIL)};`);
}

export async function loginAsMandant(page: Page, request: APIRequestContext): Promise<void> {
  await resetMagicLinkLimits();
  // Alte Mails vor dem Request entfernen, damit wir sicher den neuen Token
  // greifen. Nicht in fetchMagicLink löschen: dort wäre die Mail schon erzeugt.
  await clearMailhogMessages(request);
  const previousMailIds = await existingMailIds(request);

  // Schritt 1: Magic-Link anfordern
  await submitMagicLink(page);

  // Schritt 2: Magic-Link aus MailHog holen (via APIRequestContext)
  let link: string | null = null;
  await expect
    .poll(
      async () => {
        link = await fetchMailLink(request, PORTAL_EMAIL, MAGIC_LINK, previousMailIds);
        return link !== null;
      },
      {
        message:
          'Neuer Magic-Link muss nach der aktuellen Login-Anfrage eintreffen (Worker läuft?)',
        timeout: 20_000,
      },
    )
    .toBe(true);
  if (!link) throw new Error('Magic-Link nicht in MailHog gefunden.');

  // Schritt 3: Link folgen -> Login. Er nennt die öffentliche Adresse mit https;
  // der Prüfserver spricht nur http.
  const { pathname, search } = new URL(link);
  await page.goto(portalUrl(pathname + search), { waitUntil: 'domcontentloaded' });
  // Seit 666c7ab zeigt die Verify-Seite pro Mandantenprofil einen Button
  // ("{Mandant} / Als {Kontakt} öffnen") statt eines einzelnen "Anmelden".
  await page
    .getByRole('button', { name: /öffnen/i })
    .first()
    .click();
  // Wait for redirect to dashboard (may take a moment with Turbopack)
  await page.waitForURL(/\/portal\/dashboard/, { timeout: 15_000 }).catch(() => {});
  await expectPortalDashboardReady(page);
}

/** Aktiver Kontakt mit dieser Adresse beim Mandanten; Kennung des Kontakts. */
export function ensurePortalContact(clientId: string, email: string): string {
  return psql(
    `INSERT INTO client_contact (tenant_id, client_id, email, full_name, updated_at)
     SELECT tenant_id, id, ${sqlText(email)}, 'Anna Muster', now() FROM client
      WHERE id = ${sqlText(clientId)}
     ON CONFLICT (tenant_id, client_id, email)
     DO UPDATE SET active = true, notifications_enabled = true
     RETURNING id;`,
  ).split(/\s/)[0]!;
}

/** Anmeldung eines Kontakts mit einem eigenen Einmal-Link, ohne Mailversand. */
export async function loginAsContact(
  page: Page,
  contactId: string,
  clientName: string,
): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  psql(
    `INSERT INTO magic_link (tenant_id, contact_id, email, token_hash, expires_at)
     SELECT tenant_id, id, email, ${sqlText(hash)}, now() + interval '10 minutes'
       FROM client_contact WHERE id = ${sqlText(contactId)};`,
  );
  await page.goto(portalUrl(`/portal/login/verify?token=${token}`));
  await page.getByRole('button', { name: clientName }).click();
  await expect(page).toHaveURL(/\/portal\/dashboard/, { timeout: 30_000 });
  await expectPageReady(page);
}

export async function expectPortalDashboardReady(page: Page, timeout = 20_000): Promise<void> {
  await expect(page).toHaveURL(/\/portal\/dashboard/, { timeout });

  const dashboardShell = page
    .getByRole('heading', { name: /Hallo/i })
    .or(page.getByText(/Ubersicht|Übersicht/i))
    .first();

  try {
    await expect(
      dashboardShell,
      'Portal-Dashboard muss nach Magic-Link-Login gerendert sein',
    ).toBeVisible({ timeout });
    await expect(page.getByRole('link', { name: /Dokumente/i })).toBeVisible({ timeout: 10_000 });
    // Nach der Profilwahl navigiert der Router clientseitig; die Seite gilt
    // erst mit hydriertem Inhalt als bereit für den nächsten Schritt.
    await expectPageReady(page);
  } catch (e) {
    const body = await page
      .locator('body')
      .innerText({ timeout: 1000 })
      .catch(() => '');
    throw new Error(
      `Portal-Dashboard wurde nicht fertig gerendert. url=${page.url()} body=${body.replace(/\s+/g, ' ').slice(0, 800)} cause=${(e as Error).message}`,
      { cause: e },
    );
  }
}

export async function clearMailhogMessages(request: APIRequestContext): Promise<void> {
  // Gemeinsame lokale Testmails bleiben bei reinen UI-Stichproben erhalten.
  // CI nutzt weiterhin seine isolierten, vor jedem Login geleerten Services.
  if (process.env['E2E_PRESERVE_SHARED_SERVICES'] === 'true') return;
  try {
    await request.delete(`${MAILHOG_URL}/api/v1/messages`);
  } catch {
    // best-effort: einzelne Tests prüfen MailHog-Erreichbarkeit explizit
  }
}

async function existingMailIds(request: APIRequestContext): Promise<Set<string>> {
  if (process.env['E2E_PRESERVE_SHARED_SERVICES'] !== 'true') return new Set();
  const response = await request.get(`${MAILHOG_URL}/api/v2/messages?limit=50`);
  if (!response.ok()) throw new Error('Vorhandene lokale Testmails konnten nicht gelesen werden.');
  const data = await response.json();
  return new Set((data.items ?? []).map((item: { ID: string }) => item.ID));
}

/** Neuester Link in den Testmails an `email`, auf den `muster` passt. */
export async function fetchMailLink(
  request: APIRequestContext,
  email: string,
  muster: RegExp,
  previousMailIds: ReadonlySet<string> = new Set(),
): Promise<string | null> {
  const res = await request.get(`${MAILHOG_URL}/api/v2/messages?limit=50`);
  if (!res.ok()) return null;
  const data = await res.json();
  const items: Array<{
    ID: string;
    Content?: { Headers?: Record<string, string[]>; Body?: string };
    MIME?: { Parts?: Array<{ Body?: string }> };
  }> = data.items ?? [];

  // Sort by newest first using item index (higher index = newer in reversed array)
  for (const msg of items) {
    if (previousMailIds.has(msg.ID)) continue;
    const headers = msg.Content?.Headers ?? {};
    const to = Array.isArray(headers['To']) ? headers['To'].join(' ') : (headers['To'] ?? '');
    if (!to.includes(email)) continue;

    const bodies = [msg.Content?.Body, ...(msg.MIME?.Parts ?? []).map((p) => p.Body)].filter(
      Boolean,
    ) as string[];
    for (let body of bodies) {
      // Remove soft line breaks (quoted-printable = at end of line)
      body = body.replace(/=\r?\n/g, '');
      // Decode =3D -> = (quoted-printable equals sign)
      body = body.replace(/=3D/g, '=');
      // Strip zero-width characters (U+E0085 = EE 80 85 in UTF-8 / quoted-printable)
      body = body.replace(/=EE=80=85/g, '');
      // Some text parts escape underscores as \_; tokens are base64url and use
      // literal underscores, not backslash-escaped ones.
      body = body.replace(/\\_/g, '_');

      const match = body.match(muster);
      if (match) return match[0];
    }
  }
  return null;
}

/** Nur Magic-Link anfordern, kein Login (für negative Tests) */
export async function requestMagicLink(page: Page): Promise<void> {
  await resetMagicLinkLimits();
  await submitMagicLink(page);
}

async function submitMagicLink(page: Page): Promise<void> {
  await openPortalLogin(page);
  await page.getByLabel('E-Mail-Adresse').fill(PORTAL_EMAIL);
  await expectServerActionResponse(page, () =>
    page.getByRole('button', { name: /Login-Link anfordern/i }).click(),
  );
  await expect(page.getByText(/Login-Link verschickt/i)).toBeVisible({ timeout: 5000 });
}
