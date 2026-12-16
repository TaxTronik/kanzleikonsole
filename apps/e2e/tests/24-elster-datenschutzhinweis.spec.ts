// Fachkatalog: ELSTER-PRIVACY-NOTICE-001
//
// Kenntnisnahme des Datenschutzhinweises der Finanzverwaltung vor der ersten
// ELSTER-Kontoabfrage, im Browser:
//   1. Ein frischer Mandant mit Steuerverbindung (per SQL); die Seite
//      „Steuerkonto (ELSTER)“ zeigt statt des Abfrageformulars den Hinweis.
//   2. Der Dialog zeigt den hinterlegten Wortlaut; „Kenntnisnahme bestätigen“
//      bleibt gesperrt, bis das Häkchen gesetzt ist (Vorbelegung: leer).
//   3. Nach der Bestätigung erscheint das Abfrageformular; in der Datenbank
//      stehen genau eine Kenntnisnahme der Person für diese Fassung und genau
//      ein Audit-Ereignis.
// Voraussetzung wie im CI-Job e2e-paranoid: frische Datenbank mit Dev-Seed,
// DEV_SKIP_TOTP und im Serverprozess ELSTER_BRIDGE_URL/ELSTER_BRIDGE_TOKEN
// (die Spec ruft die Bridge nicht auf) sowie ELSTER_PRIVACY_NOTICE_FILE auf die
// Testfassung apps/e2e/fixtures/elster-datenschutzhinweis-test.txt. Es wird
// nichts an ELSTER übermittelt.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { ADMIN_EMAIL, loginAsAdmin } from './helpers/auth';
import { psql } from './helpers/postgres';

const NOTICE_FILE = fileURLToPath(
  new URL('../fixtures/elster-datenschutzhinweis-test.txt', import.meta.url),
);

function sqlText(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** SHA-256 der Fassung wie in server/elster/privacy-notice.ts (normalisiert, NFC). */
function noticeSha256(raw: string): string {
  const text = raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .normalize('NFC');
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function insertClientWithTaxRegistration(clientId: string, name: string): void {
  psql(`
    WITH lead_staff AS (
      SELECT s.id, s.tenant_id FROM staff_user s
       WHERE s.email = ${sqlText(ADMIN_EMAIL)}
       LIMIT 1
    ),
    created AS (
      INSERT INTO client (id, tenant_id, kind, name, allow_active, updated_at)
      SELECT ${sqlText(clientId)}::uuid, lead_staff.tenant_id, 'JURPERS', ${sqlText(name)}, false, now()
        FROM lead_staff
      RETURNING id, tenant_id
    ),
    responsible AS (
      INSERT INTO client_responsibility (tenant_id, client_id, staff_id, role)
      SELECT created.tenant_id, created.id, lead_staff.id, 'HAUPTBEARBEITER' FROM created, lead_staff
    )
    INSERT INTO client_tax_registration (tenant_id, client_id, label, state_code, number_elster,
      tax_office_code, tax_office_name, is_primary, updated_at)
    SELECT tenant_id, id, 'Umsatzsteuer', 'BY', '9198012345670', '9198', 'Testfinanzamt', true, now()
      FROM created;
  `);
}

test.describe('ELSTER: Kenntnisnahme des Datenschutzhinweises vor der Kontoabfrage', () => {
  test('Hinweis statt Formular, Bestätigung mit Häkchen, danach das Abfrageformular', async ({
    page,
  }) => {
    const clientId = randomUUID();
    insertClientWithTaxRegistration(clientId, `Beispiel GmbH ELSTER ${clientId.slice(0, 8)}`);
    const staffId = psql(
      `SELECT id FROM staff_user WHERE email = ${sqlText(ADMIN_EMAIL)} LIMIT 1;`,
    );
    expect(staffId).toMatch(/^[0-9a-f-]{36}$/);
    const sha = noticeSha256(readFileSync(NOTICE_FILE, 'utf8'));
    const acknowledgements = () =>
      psql(
        `SELECT count(*) FROM elster_privacy_acknowledgement
          WHERE staff_user_id = ${sqlText(staffId)}::uuid AND notice_sha256 = ${sqlText(sha)};`,
      );
    const auditEvents = () =>
      psql(
        `SELECT count(*) FROM audit_log
          WHERE actor_id = ${sqlText(staffId)}::uuid
            AND action = 'elster.privacy_notice.acknowledge';`,
      );
    // Kenntnisnahmen sind unveränderlich: Die Spec braucht eine frische Datenbank.
    expect(acknowledgements(), 'Kenntnisnahme vor dem Lauf (frische Datenbank nötig)').toBe('0');
    expect(auditEvents()).toBe('0');

    await loginAsAdmin(page);
    await page.goto(`/staff/clients/${clientId}/elster`);
    await expect(page.getByRole('heading', { name: 'Steuerkonto (ELSTER)' })).toBeVisible();

    // 1. Vor der Kenntnisnahme: Hinweis statt Formular.
    const open = page.getByRole('button', { name: 'Datenschutzhinweis lesen' });
    await expect(open).toBeVisible();
    await expect(page.locator('#elster-tax-registration')).toHaveCount(0);

    // 2. Dialog mit Wortlaut; Bestätigen erst mit Häkchen.
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Datenschutzhinweis der Finanzverwaltung' });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole('region', { name: 'Wortlaut des Datenschutzhinweises' }),
    ).toContainText('TESTFASSUNG FÜR DEN E2E-LAUF');
    await expect(dialog.getByText(`Fassung ${sha.slice(0, 12)}`)).toBeVisible();
    const read = dialog.getByLabel(
      'Ich habe den Datenschutzhinweis der Finanzverwaltung gelesen und zur Kenntnis genommen.',
    );
    const confirm = dialog.getByRole('button', { name: 'Kenntnisnahme bestätigen' });
    await expect(read).not.toBeChecked();
    await expect(confirm).toBeDisabled();
    await read.check();
    await expect(confirm).toBeEnabled();
    await confirm.click();

    // 3. Danach das Abfrageformular; genau eine Kenntnisnahme und ein Audit-Ereignis.
    await expect(dialog).toBeHidden();
    await expect(page.locator('#elster-tax-registration')).toBeVisible();
    await expect(open).toHaveCount(0);
    expect(acknowledgements()).toBe('1');
    expect(auditEvents()).toBe('1');

    // Erneuter Aufruf: kein zweiter Hinweis, keine zweite Bestätigung.
    await page.reload();
    await expect(page.locator('#elster-tax-registration')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Datenschutzhinweis lesen' })).toHaveCount(0);
    expect(acknowledgements()).toBe('1');
    expect(auditEvents()).toBe('1');
  });
});
