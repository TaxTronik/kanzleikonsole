// Fachkatalog: PORTAL-INBOX-SUBMISSION-001, DOC-UPLOAD-JOURNAL-001.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { portalUrl } from './helpers/adressen';
import { loginAsAdmin } from './helpers/auth';
import { gotoReady } from './helpers/page-ready';
import { loginAsMandant } from './helpers/portal-auth';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoWcagViolations(page: Page, context: string): Promise<void> {
  const result = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    // Das Next.js-Dev-Tools-Portal gehoert nicht zur ausgelieferten Anwendung.
    .exclude('nextjs-portal')
    .analyze();

  await test.info().attach(`axe-${context}.json`, {
    body: JSON.stringify(result.violations, null, 2),
    contentType: 'application/json',
  });

  const summary = result.violations
    .map((violation) => {
      const targets = violation.nodes
        .flatMap((node) => node.target.map((target) => String(target)))
        .join(', ');
      return `[${violation.impact ?? 'unknown'}] ${violation.id}: ${violation.help} (${targets})`;
    })
    .join('\n');

  expect(result.violations, `${context}\n${summary}`).toEqual([]);
}

async function expectNoPageOverflow(page: Page, context: string): Promise<void> {
  const dimensions = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));

  expect(
    dimensions.scrollWidth,
    `${context}: Die Seite ist ${dimensions.scrollWidth - dimensions.clientWidth}px breiter als der Viewport.`,
  ).toBeLessThanOrEqual(dimensions.clientWidth + 1);
}

async function expectMobileNavigationEntry(page: Page, label: string): Promise<void> {
  const menuButton = page.locator('button[aria-controls="app-sidebar"]');
  await expect(menuButton).toHaveAttribute('aria-label', 'Menü öffnen');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await menuButton.focus();
  await page.keyboard.press('Enter');
  await expect(menuButton).toHaveAttribute('aria-label', 'Menü schließen');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('aside.app-sidebar')).toBeVisible();
  await expect(page.locator('aside.app-sidebar')).toHaveAttribute('role', 'dialog');
  await expect(page.locator('aside.app-sidebar')).toHaveAttribute('aria-modal', 'true');
  await expect(page.getByRole('link', { name: label, exact: true })).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(menuButton).toHaveAttribute('aria-label', 'Menü öffnen');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
}

function portalThreadLink(page: Page, subject: string) {
  return page
    .getByRole('region', { name: 'Nachrichtenverläufe' })
    .getByRole('link')
    .filter({ hasText: subject });
}

function staffThreadLink(page: Page, subject: string) {
  return page
    .getByRole('region', { name: 'Mandantenpost-Verläufe' })
    .getByRole('link')
    .filter({ hasText: subject });
}

test.describe('Sicherer Mandantenposteingang', () => {
  test('Portal-Erstellung und Staff-Arbeitskörbe sind sichtbar, responsiv und zugänglich', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const subject = `E2E Mandantenpost ${Date.now()}`;
    const message = `Automatisierter Portal-Nachweis ${Date.now()}`;

    await loginAsMandant(page, request);

    // Der Seed aktiviert clientInbox nur fuer den synthetischen Testtenant.
    await expect(page.getByRole('link', { name: 'Nachrichten', exact: true })).toBeVisible();
    await gotoReady(page, portalUrl('/portal/inbox'));
    await expect(page.getByRole('heading', { name: 'Nachrichten', exact: true })).toBeVisible();
    // E21 (TENANT-DISPLAY-NAME-001): die Schaltfläche nennt den Namen der Instanz;
    // 29-instanzname.spec.ts prüft den genauen Namen aus der Datenbank.
    const neueNachricht = page
      .locator('#main-content')
      .getByRole('link', { name: /^Nachricht an \S/ });
    await expect(neueNachricht).toBeVisible();

    await neueNachricht.click();
    await expect(page).toHaveURL(/\/portal\/inbox\/new$/);
    await expect(page.getByRole('heading', { name: /^Nachricht an \S/ })).toBeVisible();
    await expect(
      page.getByText(/alle aktiven Portal-Kontakte dieses Mandanten/i),
      'Der mandantenweite Shared-Contact-Sichtbarkeitshinweis muss vor dem Absenden sichtbar sein.',
    ).toBeVisible();
    await expect(page.getByText(/setzt keine Frist.*fachliche Annahme/i)).toBeVisible();
    await expectNoWcagViolations(page, 'portal-inbox-new');

    await page.getByLabel('Betreff').fill(subject);
    await page.getByLabel('Nachricht').fill(message);
    // Ohne Anlage bleibt dieser fachliche UI-Flow unabhaengig von ClamAV/S3.
    await page.getByRole('button', { name: 'Nachricht senden' }).click();
    await expect(page).toHaveURL(/\/portal\/inbox\/[0-9a-f-]+$/, { timeout: 20_000 });
    await expect(page.getByRole('heading', { name: subject, exact: true })).toBeVisible();
    await expect(page.getByText(message, { exact: true })).toBeVisible();

    // Antwort des Mandanten im bestehenden Verlauf.
    const reply = `Ergänzung zum Portal-Nachweis ${Date.now()}`;
    await page.getByRole('textbox', { name: 'Nachricht', exact: true }).fill(reply);
    await page.getByRole('button', { name: 'Nachricht senden' }).click();
    await expect(
      page.getByRole('region', { name: 'Nachrichten', exact: true }).getByText(reply, {
        exact: true,
      }),
    ).toBeVisible({ timeout: 20_000 });

    await gotoReady(page, portalUrl('/portal/inbox'));
    await expect(portalThreadLink(page, subject)).toBeVisible();

    await page.setViewportSize({ width: 320, height: 800 });
    await expectNoPageOverflow(page, 'portal-inbox-320');
    await expectNoWcagViolations(page, 'portal-inbox-320');
    await expectMobileNavigationEntry(page, 'Nachrichten');

    const staffPage = await page.context().newPage();
    try {
      await loginAsAdmin(staffPage);
      await gotoReady(staffPage, '/staff/inbox');
      await expect(staffPage.getByRole('heading', { name: 'Mandantenpost' })).toBeVisible();

      const workNavigation = staffPage.getByRole('navigation', { name: 'Arbeitsbereich' });
      await expect(workNavigation.getByRole('link', { name: 'Meine Arbeit' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await expect(staffThreadLink(staffPage, subject)).toBeVisible();

      await workNavigation.getByRole('link', { name: 'Team' }).click();
      await expect(staffPage).toHaveURL(/\/staff\/inbox\?scope=team$/);
      await expect(staffThreadLink(staffPage, subject)).toHaveCount(0);

      // Der Dev-Seed routet genau einen Hauptbearbeiter automatisch. Fuer den
      // Teamkorb wird derselbe Verlauf explizit freigegeben und danach geclaimt.
      await gotoReady(staffPage, '/staff/inbox');
      await staffThreadLink(staffPage, subject).click();
      await expect(staffPage.getByRole('heading', { name: subject, exact: true })).toBeVisible();
      await staffPage.getByLabel('Zuweisung').selectOption({ label: 'Teamkorb' });
      await staffPage.getByRole('button', { name: 'Zuweisen' }).click();
      await expect(staffPage.getByRole('button', { name: 'Übernehmen' })).toBeVisible();

      await gotoReady(staffPage, '/staff/inbox');
      await expect(staffThreadLink(staffPage, subject)).toHaveCount(0);
      await gotoReady(staffPage, '/staff/inbox?scope=team');
      await staffThreadLink(staffPage, subject).click();
      await staffPage.getByRole('button', { name: 'Übernehmen' }).click();
      await expect(staffPage.getByRole('button', { name: 'Übernehmen' })).toHaveCount(0);
      await expect(staffPage.getByLabel('Zuweisung').locator('option:checked')).toHaveText(
        /\(ich\)$/,
      );

      await gotoReady(staffPage, '/staff/inbox');
      await expect(staffThreadLink(staffPage, subject)).toBeVisible();
      await staffPage
        .getByRole('navigation', { name: 'Arbeitsbereich' })
        .getByRole('link', { name: 'Team' })
        .click();
      await expect(staffPage).toHaveURL(/\/staff\/inbox\?scope=team$/);
      await expect(staffThreadLink(staffPage, subject)).toHaveCount(0);

      await staffPage.setViewportSize({ width: 320, height: 800 });
      await staffPage
        .getByRole('navigation', { name: 'Arbeitsbereich' })
        .getByRole('link', { name: 'Meine Arbeit' })
        .click();
      await expect(staffPage).toHaveURL(/\/staff\/inbox$/);
      await expectNoPageOverflow(staffPage, 'staff-inbox-320');
      await expectNoWcagViolations(staffPage, 'staff-inbox-320');
      await expectMobileNavigationEntry(staffPage, 'Mandantenpost');
    } finally {
      await staffPage.close();
    }
  });

  // Virenscan, Object Store und Datenbank laufen echt: Der Bucket `general`
  // vergibt keine Objektversion, der Upload muss trotzdem abschließen.
  test('Anlagen kommen mit neuem Anliegen und Antwort an und lassen sich übernehmen', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const subject = `E2E Anlagen ${Date.now()}`;
    const pdf = (name: string) => ({
      name,
      mimeType: 'application/pdf',
      buffer: Buffer.from(`%PDF-1.4\n% ${subject} ${name}\n%%EOF\n`),
    });

    await loginAsMandant(page, request);
    await gotoReady(page, portalUrl('/portal/inbox/new'));
    await page.getByLabel('Betreff').fill(subject);
    await page.getByLabel('Nachricht').fill('Unterlagen anbei.');
    await page
      .getByLabel('Anlagen (optional)')
      .setInputFiles([pdf('beleg-1.pdf'), pdf('beleg-2.pdf')]);
    await page.getByRole('button', { name: 'Nachricht senden' }).click();
    await expect(page).toHaveURL(/\/portal\/inbox\/[0-9a-f-]+$/, { timeout: 40_000 });
    const messages = page.getByRole('region', { name: 'Nachrichten', exact: true });
    await expect(messages.getByText('beleg-1.pdf')).toBeVisible();
    await expect(messages.getByText('beleg-2.pdf')).toBeVisible();

    await page.getByRole('textbox', { name: 'Nachricht', exact: true }).fill('Nachtrag.');
    await page.getByLabel('Anlagen (optional)').setInputFiles([pdf('beleg-3.pdf')]);
    await page.getByRole('button', { name: 'Nachricht senden' }).click();
    await expect(messages.getByText('beleg-3.pdf')).toBeVisible({ timeout: 40_000 });

    const staffPage = await page.context().newPage();
    try {
      await loginAsAdmin(staffPage);
      await gotoReady(staffPage, '/staff/inbox');
      await staffThreadLink(staffPage, subject).click();
      const attachment = staffPage.getByRole('listitem').filter({ hasText: 'beleg-1.pdf' });
      await attachment.getByLabel('Aktiver Dokumenttyp').selectOption({ index: 1 });
      await attachment.getByRole('button', { name: 'Übernehmen' }).click();
      await expect(attachment.getByText('Übernommen als')).toBeVisible({ timeout: 40_000 });
    } finally {
      await staffPage.close();
    }
  });
});
