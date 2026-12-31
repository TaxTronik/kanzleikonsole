// Fachkatalog: TENANT-DISPLAY-NAME-001
// E21: Portal, Login-Mail und Verwaltung nennen die betreuende Stelle mit dem
// Namen der Instanz (tenant.name) statt mit dem Gattungswort „Kanzlei“. Der
// erwartete Name kommt aus der Datenbank der Fixture, nicht aus dem Test.
import { expect, test, type APIRequestContext } from '@playwright/test';
import { portalUrl } from './helpers/adressen';
import { loginAsAdmin } from './helpers/auth';
import { gotoReady } from './helpers/page-ready';
import { loginAsMandant, PORTAL_EMAIL } from './helpers/portal-auth';
import { psql } from './helpers/postgres';

const MAILHOG_URL = process.env['E2E_MAILHOG_URL'] ?? 'http://127.0.0.1:8025';

/** Gattungswort für die betreuende Stelle, wie es vor E21 im Portal stand. */
const GATTUNGSWORT = /Ihrer? (?:Steuer)?[Kk]anzlei|Nachricht an Kanzlei|Rechnungen Ihrer/;

function sqlText(wert: string): string {
  return `'${wert.replace(/'/g, "''")}'`;
}

/** Name der Instanz des Portal-Kontakts, wie ihn die Anzeige bereinigt. */
function instanzNameDesPortalKontakts(): string {
  const roh = psql(
    `SELECT t.name FROM tenant t JOIN client_contact c ON c.tenant_id = t.id
      WHERE c.email = ${sqlText(PORTAL_EMAIL)} AND c.active
      ORDER BY c.created_at LIMIT 1`,
  );
  const name = roh.replace(/\s+/g, ' ').trim();
  // Die Fixture nutzt einen kurzen, sauberen Namen; Kürzung und Rückfall belegen
  // die Unit-Tests (apps/web/src/server/settings/__tests__/instanz-name.test.ts).
  expect(name, 'Tenant des Portal-Kontakts braucht einen Namen').not.toBe('');
  expect(Array.from(name).length).toBeLessThanOrEqual(80);
  return name;
}

function dekodiere(body: string, encoding: string | undefined): string {
  const art = (encoding ?? '').toLowerCase();
  if (art === 'base64') return Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8');
  if (art === 'quoted-printable') {
    const ohneUmbruch = body.replace(/=\r?\n/g, '');
    const bytes: number[] = [];
    for (let i = 0; i < ohneUmbruch.length; i++) {
      const hex = ohneUmbruch.slice(i + 1, i + 3);
      if (ohneUmbruch[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(hex)) {
        bytes.push(parseInt(hex, 16));
        i += 2;
      } else {
        bytes.push(...Buffer.from(ohneUmbruch[i]!, 'utf8'));
      }
    }
    return Buffer.from(bytes).toString('utf8');
  }
  return body;
}

interface MailhogTeil {
  Headers?: Record<string, string[]>;
  Body?: string;
}

/** Textteil der jüngsten Mail an `email` (MailHog API v2). */
async function juengsteTextmail(request: APIRequestContext, email: string): Promise<string> {
  const res = await request.get(`${MAILHOG_URL}/api/v2/messages?limit=50`);
  expect(res.ok(), 'MailHog muss erreichbar sein').toBe(true);
  const data = (await res.json()) as {
    items?: Array<{ Content?: MailhogTeil; MIME?: { Parts?: MailhogTeil[] } }>;
  };
  for (const msg of data.items ?? []) {
    const to = (msg.Content?.Headers?.['To'] ?? []).join(' ');
    if (!to.includes(email)) continue;
    const teile = msg.MIME?.Parts?.length ? msg.MIME.Parts : [msg.Content ?? {}];
    const text = teile.find((teil) =>
      (teil.Headers?.['Content-Type'] ?? []).join(' ').toLowerCase().includes('text/plain'),
    );
    if (!text?.Body) continue;
    return dekodiere(text.Body, text.Headers?.['Content-Transfer-Encoding']?.[0]);
  }
  throw new Error(`Keine Textmail an ${email} in MailHog gefunden.`);
}

test.describe('Name der Instanz statt „Kanzlei“ (E21)', () => {
  test('Portal und Login-Mail nennen den Namen der Instanz', async ({ page, request }) => {
    test.setTimeout(120_000);
    const name = instanzNameDesPortalKontakts();

    await loginAsMandant(page, request);

    // Login-Mail (Ersatztext und Standardvorlage grüßen mit {{tenant.name}}).
    const mail = await juengsteTextmail(request, PORTAL_EMAIL);
    expect(mail.replace(/\r\n/g, '\n')).toContain(`Mit freundlichen Grüßen\n${name}`);
    expect(mail).not.toMatch(/Steuerkanzlei|Ihre Kanzlei/);

    // Startseite: Untertitel und Schaltfläche zur Mandantenpost.
    const main = page.locator('#main-content');
    await expect(main.getByText(`Übersicht über offene Anforderungen von ${name}.`)).toBeVisible();
    await expect(main.getByRole('link', { name: `Nachricht an ${name}` })).toBeVisible();
    await expect(main).not.toContainText(GATTUNGSWORT);

    // Anforderungen und Mandantenpost.
    await gotoReady(page, portalUrl('/portal/requests'));
    await expect(
      main.getByText(`Anfragen von ${name}, die Sie beantworten oder zu denen Sie Belege`),
    ).toBeVisible();
    await expect(main).not.toContainText(GATTUNGSWORT);

    await gotoReady(page, portalUrl('/portal/inbox/new'));
    await expect(main.getByRole('heading', { name: `Nachricht an ${name}` })).toBeVisible();
  });

  test('Verwaltung der E-Mail-Vorlagen nennt den Namen der Instanz', async ({ page }) => {
    const name = instanzNameDesPortalKontakts();
    const admin = psql(
      `SELECT t.name FROM tenant t JOIN staff_user s ON s.tenant_id = t.id
        WHERE s.email = 'admin@taxtronik.local' LIMIT 1`,
    );
    expect(admin.replace(/\s+/g, ' ').trim(), 'Admin und Portal-Kontakt im selben Tenant').toBe(
      name,
    );

    await loginAsAdmin(page);
    await gotoReady(page, '/staff/admin/email-templates');

    const standard = page.getByRole('region', { name: 'System-Vorlagen mit Standardtext' });
    await expect(standard).toContainText(`Für diese Anlässe hat ${name} keine eigene Vorlage`);
    await expect(standard).toContainText('{{tenant.name}}');
    await expect(standard).not.toContainText('Ihre Kanzlei');

    // Zweiter Teil (Staff-Bereich): Module und Erscheinungsbild nennen die Instanz;
    // das Erscheinungsbild erklärt, woher der Name in Texten an Mandantinnen kommt.
    const main = page.locator('#main-content');
    await gotoReady(page, '/staff/admin/settings/modules');
    await expect(main.getByText(`Welche Bereiche der App nutzt ${name}?`)).toBeVisible();
    await gotoReady(page, '/staff/admin/settings/branding');
    await expect(
      main.getByText(`nennen die Instanz mit dem Namen aus der Einrichtung: ${name}.`),
    ).toBeVisible();
    await expect(main).not.toContainText(/Ihre Kanzlei|der Kanzlei\./);
  });
});
