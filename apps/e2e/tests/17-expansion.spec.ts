// Fachkatalog: ACCESS-TENANT-RLS-001, PAYROLL-INTAKE-001, MAIL-INBOX-001,
// FORM-SCHEMA-SNAPSHOT-001, MANDATE-STRUCTURE-001, CLIENT-ASSISTANCE-001,
// WORKFLOW-DEPENDENCY-001, ACCESS-CLIENT-MODE-001.
import { test, expect } from '@playwright/test';
import { portalUrl } from './helpers/adressen';
import { loginAsAdmin } from './helpers/auth';
import { chooseClient } from './helpers/client-combobox';
import { BOOKER_EMAIL, loginAs, snapshot } from './helpers/fibu';
import { psql } from './helpers/postgres';

test.describe('isolated opt-in expansion browser integration', () => {
  test.setTimeout(180_000);
  test('anonymous requests cannot download payroll, assistance or mailbox files', async ({
    request,
    page,
  }) => {
    const id = '11111111-1111-4111-8111-111111111111';
    for (const path of [
      `/api/staff/mailbox/attachments/${id}`,
      `/api/staff/payroll/${id}/attachments/${id}`,
      portalUrl(`/api/portal/payroll/${id}/attachments/${id}`),
    ]) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect([401, 403]).toContain(response.status());
    }
    await page.goto(portalUrl('/payroll/employee'));
    await expect(page.getByRole('heading').first()).toBeVisible();
    await expect(page.getByText('Mustermann GmbH', { exact: true })).toHaveCount(0);
  });
  test('staff can open every enabled expansion workspace without runtime errors', async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const paths = [
      '/staff/knowledge/context',
      '/staff/year-end',
      '/staff/interactions',
      '/staff/mailbox',
      '/staff/payroll',
      '/staff/client-assistance',
      '/staff/mandate-expansion/structure',
      '/staff/mandate-expansion/dependencies',
      '/staff/mandate-expansion/offboarding',
      '/staff/mandate-expansion/vdb',
      '/staff/admin/screening',
      '/staff/stbvv',
    ];
    for (const path of paths) {
      const response = await page.goto(path, { waitUntil: 'domcontentloaded' });
      expect(response?.status(), path).toBeLessThan(400);
      await expect(page).toHaveURL(
        new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:\\?.*)?$'),
      );
      await expect(page.locator('h1').first(), path).toBeVisible();
      await expect(page.getByText(/Application error:|Internal Server Error/)).toHaveCount(0);
    }
  });
  test('a personal invitation grants only its own employee draft and revocation ends that session', async ({
    page,
    browser,
  }) => {
    await loginAsAdmin(page);
    await page.goto('/staff/payroll');
    await page.getByText('Neuen Personalvorgang vorbereiten', { exact: true }).click();
    await chooseClient(page, page.getByRole('combobox', { name: /^Mandat/ }), 'Mustermann GmbH');
    // Nach der Mandatswahl lädt die Seite nur dessen aktive Kontakte nach.
    await page
      .getByLabel('Ausdrücklich berechtigter Arbeitgeberkontakt')
      .selectOption({ label: 'Max Mustermann' });
    const label = 'Browsertest Personal ' + Date.now();
    await page.getByLabel('Bezeichnung der Person').fill(label);
    await page
      .getByLabel('Abgabe-/Zugriffsende')
      .fill(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
    await page.getByRole('button', { name: 'Einzelvorgang anlegen' }).click();
    await page.getByRole('link', { name: 'Ergebnis öffnen' }).click();
    await expect(page.getByRole('heading', { name: label })).toBeVisible();
    await page
      .getByRole('button', { name: 'Neuen persönlichen Arbeitnehmerlink erstellen' })
      .click();
    const link = await page
      .getByRole('link', { name: 'Persönlicher Arbeitnehmerlink (vertraulich weitergeben)' })
      .getAttribute('href');
    expect(link).toContain('#invite=');
    // Der Link nennt die öffentliche Adresse mit https; der Prüfserver spricht nur http.
    const { pathname, hash } = new URL(link!);
    const guest = await browser.newContext();
    try {
      const personal = await guest.newPage();
      await personal.goto(portalUrl(pathname + hash));
      await personal.getByRole('button', { name: 'Persönlichen Vorgang öffnen' }).click();
      await expect(personal.getByLabel('Vorname', { exact: false })).toBeVisible();
      await expect.poll(() => new URL(personal.url()).hash.length).toBe(0);
      await expect(
        personal.getByRole('button', { name: 'Persönlichen Vorgang öffnen' }),
      ).toHaveCount(0);
      expect((await guest.cookies()).some((c) => c.name.includes('staff_session'))).toBe(false);
      await expect(
        personal.getByLabel('Vereinbarte Bruttovergütung in EUR', { exact: false }),
      ).toHaveCount(0);
      await personal.getByLabel('Vorname', { exact: false }).fill('Synthetischer Name');
      await personal.getByRole('button', { name: 'Auswahl speichern' }).click();
      await expect(personal.getByRole('status').filter({ hasText: 'Gespeichert.' })).toBeVisible();
      await personal.reload();
      await expect(personal.getByLabel('Vorname', { exact: false })).toHaveValue(
        'Synthetischer Name',
      );
      await page
        .getByRole('button', { name: 'Neuen persönlichen Arbeitnehmerlink erstellen' })
        .click();
      await expect(
        page.getByRole('link', { name: 'Persönlicher Arbeitnehmerlink (vertraulich weitergeben)' }),
      ).not.toHaveAttribute('href', link!);
      await personal.reload();
      await expect(personal.getByLabel('Vorname', { exact: false })).toHaveCount(0);
    } finally {
      await guest.close();
    }
  });
  test('an assistant case reaches the review only through the submit button', async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto('/staff/client-assistance');
    await chooseClient(page, page.getByRole('combobox', { name: 'Mandant' }), 'Mustermann GmbH');
    await page.getByRole('button', { name: 'Öffnen', exact: true }).click();
    await page.getByRole('link', { name: 'Eigenbeleg', exact: true }).click();
    const purpose = 'Browsertest Eigenbeleg ' + Date.now();
    await page.getByLabel('Tag des Geschäftsvorfalls *').fill('2026-12-01');
    await page.locator('[name="answer.amount"]').fill('12,50');
    for (const name of ['recipient', 'purpose', 'missingReason', 'creator'])
      await page.locator(`[name="answer.${name}"]`).fill(purpose);
    await page.getByRole('button', { name: 'Entwurf speichern' }).click();
    await expect(page.getByText(/^V1 · Entwurf · /)).toBeVisible();
    await expect(page.getByLabel('Prüfvermerk')).toHaveCount(0);

    await page.getByLabel('Ich bestätige die Richtigkeit meiner Angaben.').check();
    await page.getByRole('button', { name: 'Einreichen', exact: true }).click();
    await expect(page.getByText(/^V2 · Eingereicht · /)).toBeVisible();
    await expect(page.getByLabel('Prüfvermerk')).toBeVisible();
  });
  test('dependencies require explicit matching years before they can be connected', async ({
    page,
    browser,
  }, testInfo) => {
    await loginAsAdmin(page);
    await page.goto('/staff/mandate-expansion/dependencies');
    await page.getByRole('combobox', { name: 'Vorleistung', exact: true }).selectOption({
      label: 'Abhängigkeit Quelle · Veranlagung Quelle · Jahr unbestätigt · Prüfung Quelle',
    });
    await page.getByRole('combobox', { name: 'Abhängiger Schritt', exact: true }).selectOption({
      label: 'Abhängigkeit Ziel · Veranlagung Ziel · Jahr unbestätigt · Prüfung Ziel',
    });
    await page.getByRole('button', { name: 'Abhängigkeit hinzufügen', exact: true }).click();
    await expect(
      page.getByText(
        'Beide Workflowvorgänge müssen ausdrücklich demselben Veranlagungsjahr zugeordnet sein.',
        { exact: true },
      ),
    ).toBeVisible();
    await page.getByText('Veranlagungsjahre bestätigen', { exact: true }).click();
    for (const name of ['Quelle', 'Ziel']) {
      const form = page
        .locator('form')
        .filter({ hasText: `Abhängigkeit ${name} · Veranlagung ${name}` })
        .filter({ has: page.getByRole('button', { name: 'Jahr bestätigen', exact: true }) });
      await form.locator('input[name="year"]').fill('2026');
      await form.getByRole('button', { name: 'Jahr bestätigen', exact: true }).click();
      await expect(form.getByRole('status')).toContainText('Gespeichert');
    }
    await page
      .getByRole('combobox', { name: 'Vorleistung', exact: true })
      .selectOption({ label: 'Abhängigkeit Quelle · Veranlagung Quelle · 2026 · Prüfung Quelle' });
    await page
      .getByRole('combobox', { name: 'Abhängiger Schritt', exact: true })
      .selectOption({ label: 'Abhängigkeit Ziel · Veranlagung Ziel · 2026 · Prüfung Ziel' });
    await page.getByRole('button', { name: 'Abhängigkeit hinzufügen', exact: true }).click();
    const target = page.locator('section').filter({
      has: page.getByRole('heading', {
        name: 'Abhängigkeit Ziel · Veranlagung Ziel · 2026 · Prüfung Ziel',
        level: 3,
        exact: true,
      }),
    });
    await expect(target.getByText('Wartet auf Vorleistungen', { exact: true })).toBeVisible();
    await expect(target.getByText('Bereit zur Fertigstellung', { exact: true })).toHaveCount(0);

    // Wer den abhängigen Schritt nicht öffnen darf, sieht die Verbindung nicht. Die Meldung beim
    // Ändern des Jahres verweist an die Leitung und nennt keinen Namen.
    const vertraulich = (wert: boolean) =>
      psql(`UPDATE client SET vertraulich = ${wert} WHERE name = 'Abhängigkeit Ziel';`);
    vertraulich(true);
    try {
      const employee = await loginAs(browser, BOOKER_EMAIL);
      await employee.goto('/staff/mandate-expansion/dependencies');
      await expect(
        employee.getByText('Kein Schritt, den Sie öffnen dürfen, hängt von einer Vorleistung ab.'),
      ).toBeVisible();
      await expect(employee.getByText('Abhängigkeit Ziel')).toHaveCount(0);
      await employee.getByText('Veranlagungsjahre bestätigen', { exact: true }).click();
      const year = employee
        .locator('form')
        .filter({ hasText: 'Abhängigkeit Quelle · Veranlagung Quelle' })
        .filter({ has: employee.getByRole('button', { name: 'Jahr bestätigen', exact: true }) });
      await year.locator('input[name="year"]').fill('2027');
      await year.getByRole('button', { name: 'Jahr bestätigen', exact: true }).click();
      await expect(year.getByRole('alert')).toContainText(
        'Mindestens eine führt zu einem Schritt eines Mandanten, den Sie nicht öffnen dürfen. Partner oder Admin können sie sehen und entfernen',
      );
      await expect(employee.getByText('Abhängigkeit Ziel')).toHaveCount(0);
      await snapshot(employee, testInfo, 'jahr-gesperrter-schritt');
      await employee.context().close();
    } finally {
      vertraulich(false);
    }
  });
});
