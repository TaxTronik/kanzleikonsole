// Fachkatalog: FIBU-AKTEUR-001, ACCESS-STAFF-PERMISSION-001
//
// E18 (K-R17, Prüfbericht docs/reviews/2026-12-17-fibu-abschluss.md,
// Entscheidung Rey vom 18.12.2026): Prüferkonten verwaltet nur, wer das
// Einzelrecht „Prüferkonten“ (FIBU_AUDITOR_MANAGE) hat; die Leitung hat es
// implizit und weist es in der Benutzerverwaltung Mitgliedern zu.
//
//   1. Die Erfasserin aus dem Dev-Seed (nur FIBU_BOOK) sieht keinen Menüpunkt,
//      /staff/prueferkonten zeigt „Seite nicht gefunden“ (notFound(); unter
//      staff/(protected) mit HTTP 200, weil dort ein loading.tsx streamt, siehe
//      seiten-statuscodes.test.ts).
//   2. Die Leitung sieht das Prüferkonto in der Benutzerverwaltung nur mit
//      Verweis (kein „Deaktivieren“) und weist der Erfasserin das Recht zu.
//   3. Mit dem Recht: Menüpunkt und Liste; Sperren (mit Nachfrage) und
//      „Zugang neu vergeben“ (erstes Passwort genau einmal) mit Prüfeintrag
//      im Namen der Erfasserin.
//
// Das Prüferkonto entsteht als Fixture per SQL ohne Akteur (wie Seeds und CLI;
// der Trigger staff_user_auditor_account_guard prüft nur Staff-Akteure). Das
// Anlegen über die Freigabe in fibu prüfen Unit- und DB-Suiten. Das Recht der
// Erfasserin wird vorher und nachher per SQL entfernt (Wiederholungsläufe,
// spätere Specs mit derselben Person).
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_EMAIL } from './helpers/auth';
import { BOOKER_EMAIL, loginAs, snapshot, sqlText } from './helpers/fibu';
import { psql } from './helpers/postgres';

const RECHT = 'FIBU_AUDITOR_MANAGE';

function erfasserinId(): string {
  const id = psql(
    `SELECT s.id FROM staff_user s JOIN tenant t ON t.id = s.tenant_id WHERE t.slug = 'default' AND s.email = ${sqlText(BOOKER_EMAIL)};`,
  );
  expect(id, 'Erfasserin aus dem Dev-Seed fehlt').toMatch(/^[0-9a-f-]{36}$/);
  return id;
}

function rechtEntfernen(staffId: string): void {
  psql(
    `DELETE FROM staff_permission WHERE staff_user_id = ${sqlText(staffId)} AND permission = ${sqlText(RECHT)};`,
  );
}

function prueferkontoAnlegen(): { id: string; email: string; name: string } {
  const lauf = `${Date.now()}`;
  const email = `e18-pruefer-${lauf}@finanzamt.example`;
  const name = `Anna Muster ${lauf}`;
  const id = psql(
    `INSERT INTO staff_user (tenant_id, email, full_name, password_hash, account_kind, updated_at)
     SELECT t.id, ${sqlText(email)}, ${sqlText(name)}, 'e2e-ungenutzt', 'FIBU_AUDITOR', now()
       FROM tenant t WHERE t.slug = 'default'
     RETURNING id;`,
  )
    .split('\n')[0]!
    .trim();
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  return { id, email, name };
}

async function bestaetigen(page: Page, titel: string, knopf: string): Promise<void> {
  const dialog = page.getByRole('dialog', { name: titel });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: knopf, exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test.describe('Prüferkonten nur mit dem Recht „Prüferkonten“ (E18)', () => {
  test.setTimeout(180_000);

  test('Leitung weist das Recht zu; erst dann sperrt die Erfasserin und vergibt den Zugang neu', async ({
    browser,
  }, testInfo) => {
    const erfasserin = erfasserinId();
    rechtEntfernen(erfasserin);
    const pruefer = prueferkontoAnlegen();
    try {
      // 1. Ohne das Recht: kein Menüpunkt, die Seite zeigt „Seite nicht gefunden“.
      const mitarbeiterin = await loginAs(browser, BOOKER_EMAIL);
      await expect(
        mitarbeiterin.getByRole('link', { name: 'Prüferkonten', exact: true }),
      ).toHaveCount(0);
      await mitarbeiterin.goto('/staff/prueferkonten');
      await expect(
        mitarbeiterin.getByRole('heading', { name: 'Seite nicht gefunden' }),
      ).toBeVisible();
      await expect(
        mitarbeiterin.getByRole('heading', { name: 'Prüferkonten', exact: true }),
      ).toHaveCount(0);
      await expect(mitarbeiterin.getByText(pruefer.email)).toHaveCount(0);

      // 2. Leitung: Prüferkonto nur mit Verweis, Recht der Erfasserin zuweisen.
      const leitung = await loginAs(browser, ADMIN_EMAIL);
      await leitung.goto('/staff/admin/users');
      const prueferZeile = leitung.getByRole('row').filter({ hasText: pruefer.email });
      await expect(prueferZeile.getByText('Prüferkonto', { exact: true })).toBeVisible();
      await expect(
        prueferZeile.getByRole('link', { name: /Unter „Prüferkonten“ sperren/ }),
      ).toHaveAttribute('href', '/staff/prueferkonten');
      await expect(prueferZeile.getByRole('button', { name: 'Deaktivieren' })).toHaveCount(0);
      const zeile = leitung.getByRole('row').filter({ hasText: BOOKER_EMAIL });
      await zeile.getByRole('button', { name: 'Prüferkonten', exact: true }).click();
      await zeile.getByRole('button', { name: 'Speichern' }).click();
      await expect(zeile.getByRole('button', { name: 'Speichern' })).toHaveCount(0);
      expect(
        psql(
          `SELECT count(*) FROM staff_permission WHERE staff_user_id = ${sqlText(erfasserin)} AND permission = ${sqlText(RECHT)};`,
        ),
      ).toBe('1');
      await snapshot(leitung, testInfo, '1-benutzerverwaltung');
      await leitung.context().close();

      // 3. Mit dem Recht: Menüpunkt und Liste, Sperren und Zugang neu vergeben.
      await mitarbeiterin.goto('/staff/dashboard');
      await expect(
        mitarbeiterin.getByRole('link', { name: 'Prüferkonten', exact: true }),
      ).toBeVisible();
      await mitarbeiterin.goto('/staff/prueferkonten');
      await expect(
        mitarbeiterin.getByRole('heading', { name: 'Prüferkonten', exact: true }),
      ).toBeVisible();
      const konto = mitarbeiterin.getByRole('row').filter({ hasText: pruefer.email });
      await expect(konto.getByText('Aktiv', { exact: true })).toBeVisible();

      await konto.getByRole('button', { name: 'Sperren' }).click();
      await bestaetigen(mitarbeiterin, 'Prüferkonto sperren', 'Sperren');
      await expect(konto.getByText('Gesperrt', { exact: true })).toBeVisible();
      expect(psql(`SELECT active FROM staff_user WHERE id = ${sqlText(pruefer.id)};`)).toBe('f');
      expect(
        psql(
          `SELECT actor_id FROM audit_log WHERE resource_id = ${sqlText(pruefer.id)} AND action = 'fibu.auditor.account_deactivate';`,
        ),
      ).toBe(erfasserin);

      await konto.getByRole('button', { name: 'Zugang neu vergeben' }).click();
      await bestaetigen(mitarbeiterin, 'Zugang neu vergeben', 'Neu vergeben');
      const hinweis = konto.getByRole('status');
      await expect(hinweis).toContainText(`Neues erstes Passwort für ${pruefer.email}`);
      const passwort = (await hinweis.locator('code').innerText()).trim();
      expect(passwort).toMatch(/^[A-Za-z0-9_-]{24}$/);
      expect(
        psql(
          `SELECT password_hash <> 'e2e-ungenutzt' AND NOT active FROM staff_user WHERE id = ${sqlText(pruefer.id)};`,
        ),
      ).toBe('t');
      expect(
        psql(
          `SELECT count(*) FROM audit_log WHERE resource_id = ${sqlText(pruefer.id)} AND action = 'fibu.auditor.account_reset' AND actor_id = ${sqlText(erfasserin)} AND after::text NOT LIKE ${sqlText(`%${passwort}%`)};`,
        ),
      ).toBe('1');
      await snapshot(mitarbeiterin, testInfo, '2-prueferkonten');

      // Das Passwort erscheint nur einmal.
      await mitarbeiterin.reload();
      await expect(
        mitarbeiterin.getByRole('row').filter({ hasText: pruefer.email }).getByRole('status'),
      ).toHaveCount(0);
      await expect(mitarbeiterin.getByText(passwort)).toHaveCount(0);
      await mitarbeiterin.context().close();
    } finally {
      rechtEntfernen(erfasserin);
    }
  });
});
