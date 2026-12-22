// Fachkatalog: ACCESS-TENANT-RLS-001
// Eine Person mit zwei Mandaten und zwei offenen Tabs: Nach einem Profilwechsel im
// zweiten Tab behält Next im ersten das Layout des früheren Mandanten und rendert
// nur die Seite neu. Die Seite des anderen Mandanten darf dort nicht erscheinen.
import { createHash, randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { FIXTURE_CLIENTS, fixtureClientId, sqlText } from './helpers/fibu';
import { expectPageReady, gotoReady } from './helpers/page-ready';
import { psql } from './helpers/postgres';

const EMAIL = 'zwei.mandate@example.test';
const A = FIXTURE_CLIENTS.buchung;
const B = FIXTURE_CLIENTS.einrichtung;
const SWITCHED = 'Mandantenprofil gewechselt';

/** Aktiver Kontakt derselben Person beim Mandanten; Kennung des Kontakts. */
function contactAt(fixture: 'buchung' | 'einrichtung'): string {
  return psql(
    `INSERT INTO client_contact (tenant_id, client_id, email, full_name, updated_at)
     SELECT tenant_id, id, ${sqlText(EMAIL)}, 'Anna Muster', now() FROM client
      WHERE id = ${sqlText(fixtureClientId(fixture))}
     ON CONFLICT (tenant_id, client_id, email)
     DO UPDATE SET active = true, notifications_enabled = true
     RETURNING id;`,
  ).split(/\s/)[0]!;
}

const notifications = () =>
  psql(
    `SELECT bool_and(notifications_enabled) FROM client_contact WHERE email = ${sqlText(EMAIL)};`,
  );

/** Anmeldung mit einem eigenen Einmal-Link, ohne Mailversand. */
async function login(page: Page, contactId: string): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  psql(
    `INSERT INTO magic_link (tenant_id, contact_id, email, token_hash, expires_at)
     SELECT tenant_id, id, email, ${sqlText(hash)}, now() + interval '10 minutes'
       FROM client_contact WHERE id = ${sqlText(contactId)};`,
  );
  await page.goto(`/portal/login/verify?token=${token}`);
  await page.getByRole('button', { name: A.name }).click();
  await expect(page).toHaveURL(/\/portal\/dashboard/, { timeout: 30_000 });
  await expectPageReady(page);
}

/** Mandantenname in der Seitenleiste. */
const shownClient = (page: Page) => page.locator('#app-sidebar .item-title');

async function switchTo(page: Page, name: string): Promise<void> {
  const sidebar = page.locator('#app-sidebar');
  await sidebar.getByText('Profil wechseln').click();
  await sidebar.getByRole('button', { name }).click();
  await expect(shownClient(page)).toHaveText(name, { timeout: 30_000 });
}

/** Klick in der Navigation: Next rendert nur die Seite neu. */
async function follow(page: Page, href: string): Promise<void> {
  await page.locator(`#app-sidebar nav a[href="${href}"]`).click();
  await expect(page).toHaveURL(new RegExp(`${href}$`), { timeout: 30_000 });
}

test.describe('Portal: Person mit zwei Mandaten', () => {
  test.afterAll(() => {
    psql(`DELETE FROM client_contact WHERE email = ${sqlText(EMAIL)};`);
  });

  test('zeigt und speichert nach einem Profilwechsel im zweiten Tab nichts beim falschen Mandanten', async ({
    page,
    context,
  }) => {
    test.setTimeout(180_000);
    const contact = contactAt('buchung');
    contactAt('einrichtung');
    await login(page, contact);
    const other = await context.newPage();
    await gotoReady(other, '/portal/dashboard');
    const main = page.locator('#main-content');

    // Klick auf einen Link: Hinweis statt der Daten des anderen Mandanten.
    await switchTo(other, B.name);
    await follow(page, '/portal/stammdaten');
    await expect(main.getByRole('heading', { name: SWITCHED })).toBeVisible({ timeout: 30_000 });
    await expect(shownClient(page)).toHaveText(A.name);
    await expect(main.locator('input:not([type="hidden"])')).toHaveCount(0);

    // Neuladen zeigt Name und Daten desselben Mandanten.
    await main.getByRole('button', { name: 'Seite neu laden' }).click();
    await expect(shownClient(page)).toHaveText(B.name, { timeout: 30_000 });
    await expect(main.getByLabel('Name / Firma')).toHaveValue(B.name);

    // Zurück zu einer Seite von vor dem Wechsel: Speichern lehnt der Server ab.
    await gotoReady(page, '/portal/settings');
    await follow(page, '/portal/stammdaten');
    await switchTo(other, A.name);
    await page.goBack();
    await expect(shownClient(page)).toHaveText(B.name);
    await main.locator('input[name="enabled"]').uncheck();
    await main.getByRole('button', { name: 'Speichern' }).first().click();
    await expect(main.getByText('Es wurde nichts gespeichert')).toBeVisible({ timeout: 30_000 });
    expect(notifications()).toBe('t');

    // Wahl des schon aktiven Profils im alten Tab: Name und Seite wechseln gemeinsam.
    await switchTo(page, A.name);
    await expect(main.getByRole('heading', { name: 'Hallo' })).toBeVisible();
  });

  test('entfernt beim Abmelden angefangene Eingaben aus dem Browser', async ({ page }) => {
    const contact = contactAt('buchung');
    contactAt('einrichtung');
    await login(page, contact);
    await page.evaluate(() => {
      localStorage.setItem('theme', 'dark');
      // Wie ein offener Beleg-Editor: Er legt beim Verlassen der Seite erneut ab.
      const stash = () =>
        localStorage.setItem('tx1-editor:/portal/taxone|invoice|neu', '{"notes":"Beispiel"}');
      stash();
      window.addEventListener('pagehide', stash);
      document.addEventListener('visibilitychange', stash);
    });
    await page.getByRole('button', { name: 'Konto-Menü öffnen' }).click();
    await page.getByRole('menuitem', { name: 'Abmelden' }).click();
    await expect(page).toHaveURL(/\/portal\/login/, { timeout: 30_000 });
    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(['theme']);
  });
});
