// Fachkatalog: ACCESS-TENANT-RLS-001, FIBU-PORTAL-001
// Eine Person mit zwei Mandaten und zwei offenen Tabs: Nach einem Profilwechsel im
// zweiten Tab behält Next im ersten das Layout des früheren Mandanten und rendert
// nur die Seite neu. Die Seite des anderen Mandanten darf dort nicht erscheinen.
// Dasselbe gilt in taxone („Mein Betrieb“) gegen den echten fibu-Dienst: Weder eine
// Aktion noch ein Hochladen aus dem alten Tab landet beim anderen Mandanten (K-N01).
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { portalUrl } from './helpers/adressen';
import { ADMIN_EMAIL } from './helpers/auth';
import { FIXTURE_CLIENTS, fixtureClientId, loginAs, sqlText } from './helpers/fibu';
import { gotoReady } from './helpers/page-ready';
import { ensurePortalContact, loginAsContact } from './helpers/portal-auth';
import { psql } from './helpers/postgres';
import { chooseFiles, eInvoice, openInbound, unlockTaxone } from './helpers/taxone';

const EMAIL = 'zwei.mandate@example.test';
const A = FIXTURE_CLIENTS.buchung;
const B = FIXTURE_CLIENTS.einrichtung;
const SWITCHED = 'Mandantenprofil gewechselt';

/** Aktiver Kontakt derselben Person beim Mandanten; Kennung des Kontakts. */
const contactAt = (fixture: 'buchung' | 'einrichtung') =>
  ensurePortalContact(fixtureClientId(fixture), EMAIL);

const notifications = () =>
  psql(
    `SELECT bool_and(notifications_enabled) FROM client_contact WHERE email = ${sqlText(EMAIL)};`,
  );

const login = (page: Page, contactId: string) => loginAsContact(page, contactId, A.name);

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
    await gotoReady(other, portalUrl('/portal/dashboard'));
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
    await gotoReady(page, portalUrl('/portal/settings'));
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

  test('K-N01: taxone nimmt aus dem alten Tab weder Frage noch Beleg für den anderen Mandanten an', async ({
    browser,
    page,
    context,
  }) => {
    test.setTimeout(300_000);
    const run = randomUUID().slice(0, 8);
    const lead = await loginAs(browser, ADMIN_EMAIL);
    for (const fixture of ['buchung', 'einrichtung'] as const) {
      await unlockTaxone(lead, fixtureClientId(fixture));
    }
    await lead.context().close();
    const contact = contactAt('buchung');
    contactAt('einrichtung');
    await login(page, contact);
    const other = await context.newPage();
    const main = page.locator('#main-content');
    const refused = main.getByText('Das Mandantenprofil wurde inzwischen gewechselt.');

    // Angefangene Frage im alten Tab: Sie geht an keinen der beiden Mandanten.
    const question = main.getByLabel('Ihre Frage');
    await gotoReady(page, portalUrl('/portal/taxone/fragen'), question);
    await question.fill(`Gehört ${run} zu meinem Betrieb?`);
    await gotoReady(other, portalUrl('/portal/dashboard'));
    await switchTo(other, B.name);
    await main.getByRole('button', { name: /abgeben$/ }).click();
    await expect(refused).toBeVisible({ timeout: 30_000 });
    await expect(question).toHaveValue(`Gehört ${run} zu meinem Betrieb?`);
    expect(
      psql(`SELECT count(*) FROM portal_inbox_message WHERE body LIKE ${sqlText(`%${run}%`)};`),
    ).toBe('0');

    // Klick auf einen anderen Bereich: Hinweis statt der Daten des anderen Mandanten.
    await main.getByRole('link', { name: 'Kunden', exact: true }).click();
    await expect(main.getByRole('heading', { name: SWITCHED })).toBeVisible({ timeout: 30_000 });
    await expect(shownClient(page)).toHaveText(A.name);

    // Beleg im alten Tab: abgewiesen, nichts abgelegt; erst neu geladen angenommen.
    const invoice = eInvoice({
      number: `RE-${run}`,
      supplier: 'Beispiel Lieferant GmbH',
      date: '2026-01-02',
      net: 100,
    });
    const owners = () =>
      psql(
        `SELECT coalesce(string_agg(c.name, ','), '') FROM document d JOIN client c ON c.id = d.client_id
          WHERE d.title = ${sqlText(invoice.name)};`,
      );
    await openInbound(page);
    await expect(shownClient(page)).toHaveText(B.name);
    await switchTo(other, A.name);
    await chooseFiles(page, [invoice]);
    await expect(refused).toBeVisible({ timeout: 30_000 });
    expect(owners()).toBe('');
    await openInbound(page);
    await expect(shownClient(page)).toHaveText(A.name);
    await chooseFiles(page, [invoice]);
    await expect(
      main.getByText(`„${invoice.name}“ ist angekommen.`, { exact: false }),
    ).toBeVisible();
    expect(owners()).toBe(A.name);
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
