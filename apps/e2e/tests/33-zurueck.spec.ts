// Fachkatalog: GWG-RISK-REVIEW-001, GWG-IDENTIFICATION-EVIDENCE-001, CLIENT-ASSISTANCE-001,
// DSGVO-REQUEST-EVIDENCE-001, DSGVO-CONSENT-SNAPSHOT-001
//
// Der Browser setzt beim „Zurück“ auf eine neu geladene Seite frühere Eingaben wieder in die
// Felder ein. In Formularen mit gespeichertem Stand stünden sie dann neben der neuen Revision
// und überschrieben, was inzwischen jemand anderes gespeichert hat. Abgeschaltet ist das für
// alle Formulare in components/action-form.tsx.
import { expect, test, type Page } from '@playwright/test';
import { portalUrl } from './helpers/adressen';
import { ADMIN_EMAIL, loginAsAdmin } from './helpers/auth';
import { sqlText } from './helpers/fibu';
import { expectPageReady, expectServerActionResponse, gotoReady } from './helpers/page-ready';
import { ensurePortalContact, loginAsContact } from './helpers/portal-auth';
import { psql } from './helpers/postgres';

const ersteZeile = (sql: string) => psql(sql).split('\n')[0]!;

const ANTWORTEN = {
  jurisdiction: 0,
  industry: 0,
  pep: 0,
  cash_intensity: 0,
  transparency: 0,
  transaction_complexity: 0,
};

/** Mandant mit offener Prüfung. */
function offenePruefung() {
  const clientId = ersteZeile(
    `INSERT INTO client (tenant_id, kind, name, updated_at)
     SELECT tenant_id, 'JURPERS', 'Beispiel Rückweg GmbH', now()
       FROM staff_user WHERE email = ${sqlText(ADMIN_EMAIL)} RETURNING id;`,
  );
  psql(
    `INSERT INTO gwg_check (tenant_id, client_id, status, legal_form, register_number,
       register_authority, ownership_structure_notes, risk_answers, risk_score, risk_level,
       updated_at)
     SELECT tenant_id, id, 'DRAFT', 'GmbH', 'HRB 1', 'AG Musterstadt', 'Zwei Gesellschafter',
       ${sqlText(JSON.stringify(ANTWORTEN))}::jsonb, 0, 'LOW', now()
     FROM client WHERE id = '${clientId}';`,
  );
  return {
    seite: `/staff/clients/${clientId}/gwg`,
    lies: (spalte: string) =>
      psql(`SELECT ${spalte} FROM gwg_check WHERE client_id = '${clientId}';`),
    /** Jemand anderes speichert, während die Seite verlassen ist. */
    aendere: (werte: string) =>
      psql(`UPDATE gwg_check SET ${werte}, updated_at = now() WHERE client_id = '${clientId}';`),
  };
}

const mustermann = () =>
  ersteZeile(`SELECT id FROM client WHERE name = 'Mustermann GmbH' LIMIT 1;`);

/** Eigenbeleg des Mandanten Mustermann GmbH als Entwurf; liefert Vorgang und Seite. */
async function eigenbeleg(page: Page, bereich = '/staff') {
  const clientId = mustermann();
  const liste = `${bereich}/client-assistance?clientId=${clientId}&kind=EIGENBELEG`;
  await gotoReady(page, liste);
  await page.locator('[name="answer.date"]').fill('2026-12-01');
  await page.locator('[name="answer.amount"]').fill('12,50');
  for (const name of ['recipient', 'purpose', 'missingReason', 'creator'])
    await page.locator(`[name="answer.${name}"]`).fill('Angabe Beispiel');
  await page.getByRole('button', { name: 'Entwurf speichern' }).click();
  await expect(page.getByText(/^V1 · Entwurf · /)).toBeVisible();
  const id = ersteZeile(
    `SELECT id FROM client_assistance_case WHERE client_id = '${clientId}'
      ORDER BY created_at DESC LIMIT 1;`,
  );
  return { id, seite: `${liste}&id=${id}` };
}

/** Verlässt die Seite für ein neues Dokument, lässt `dazwischen` geschehen und geht zurück. */
async function wegUndZurueck(
  page: Page,
  dazwischen: () => unknown,
  andereSeite = '/staff/profile',
) {
  await gotoReady(page, andereSeite);
  await dazwischen();
  await page.goBack({ waitUntil: 'load' });
  await expectPageReady(page);
}

test('nach „Zurück“ überschreibt ein altes Kreuz keine neue Registernummer', async ({ page }) => {
  const { seite, lies, aendere } = offenePruefung();
  const kreuz = page.getByRole('checkbox', { name: /kein Registereintrag/ });
  const aufklappen = () => page.getByText('Stammdaten bearbeiten').click();
  await loginAsAdmin(page);
  await gotoReady(page, seite);
  await aufklappen();
  await kreuz.check();

  await wegUndZurueck(page, () => aendere(`register_number = 'HRB 2'`));

  await aufklappen();
  await expect(kreuz).not.toBeChecked();
  await expect(page.locator('#gwg-register-number')).toHaveValue('HRB 2');
  await expectServerActionResponse(page, () =>
    page.getByRole('button', { name: 'Rechtsträger-Angaben speichern' }).click(),
  );
  expect(lies('register_number')).toBe('HRB 2');
});

test('nach „Zurück“ zeigt die Risikobewertung, was sie speichert', async ({ page }) => {
  const { seite, lies } = offenePruefung();
  const auswahl = page.getByLabel('Sitz / Wohnsitz des Mandanten');
  await loginAsAdmin(page);
  await gotoReady(page, seite);
  await auswahl.selectOption('1');

  await wegUndZurueck(page, () => undefined);

  await expect(auswahl).toHaveValue('0');
  await expectServerActionResponse(page, () =>
    page.getByRole('button', { name: 'Bewertung aktualisieren' }).click(),
  );
  expect(lies(`risk_answers->>'jurisdiction'`)).toBe('0');
});

test('nach „Zurück“ überschreibt ein alter Titel keinen neueren Wissensartikel', async ({
  page,
}) => {
  const id = ersteZeile(
    `INSERT INTO kb_article (tenant_id, title, slug, body, author_id, updated_at)
     SELECT tenant_id, 'Probe Rückweg', 'probe-rueckweg-' || gen_random_uuid(), 'Text', id,
       now() - interval '1 hour'
       FROM staff_user WHERE email = ${sqlText(ADMIN_EMAIL)} RETURNING id;`,
  );
  const titel = page.getByLabel('Titel', { exact: true });
  await loginAsAdmin(page);
  await gotoReady(page, `/staff/knowledge/${id}/edit`);
  await titel.fill('Alter Titel');

  await wegUndZurueck(page, () =>
    psql(`UPDATE kb_article SET title = 'Neuer Titel', updated_at = now() WHERE id = '${id}';`),
  );

  await expect(titel).toHaveValue('Neuer Titel');
});

test('nach „Zurück“ überschreibt ein alter Antwortweg nicht den neuen am DSGVO-Antrag', async ({
  page,
}) => {
  const id = ersteZeile(
    `INSERT INTO dsgvo_request (tenant_id, type, status, subject_type, subject_email, subject_name,
       description, received_at, created_by_staff, updated_at)
     SELECT tenant_id, 'RECTIFICATION', 'IN_PROGRESS', 'EXTERNAL', 'max.mustermann@example.test',
       'Max Mustermann', 'Probe', current_date - 2, id, now() - interval '1 hour'
       FROM staff_user WHERE email = ${sqlText(ADMIN_EMAIL)} RETURNING id;`,
  );
  await loginAsAdmin(page);
  await gotoReady(page, `/staff/admin/dsgvo/${id}`);
  await page.getByLabel('Antwortweg').fill('Brief');

  await wegUndZurueck(page, () =>
    psql(`UPDATE dsgvo_request SET response_method = 'Portal', updated_at = now()
           WHERE id = '${id}';`),
  );

  await expectServerActionResponse(page, () =>
    page.getByRole('button', { name: 'Speichern', exact: true }).click(),
  );
  expect(psql(`SELECT response_method FROM dsgvo_request WHERE id = '${id}';`)).toBe('Portal');
});

test('nach „Zurück“ gilt der Prüfhaken nicht für ein neues Paket am DSGVO-Antrag', async ({
  page,
}) => {
  const id = ersteZeile(
    `INSERT INTO dsgvo_request (tenant_id, type, status, subject_type, subject_email, subject_name,
       description, received_at, created_by_staff, result_sha256, result_prepared_at,
       result_prepared_by, updated_at)
     SELECT tenant_id, 'ACCESS', 'IN_PROGRESS', 'EXTERNAL', 'max.mustermann@example.test',
       'Max Mustermann', 'Probe', current_date - 2, id, decode(repeat('01', 32), 'hex'),
       now() - interval '1 hour', id, now() - interval '1 hour'
       FROM staff_user WHERE email = ${sqlText(ADMIN_EMAIL)} RETURNING id;`,
  );
  await loginAsAdmin(page);
  await gotoReady(page, `/staff/admin/dsgvo/${id}`);
  const haken = page.locator('[name="resultReviewConfirmed"]');
  await haken.check();

  await wegUndZurueck(page, () =>
    psql(`UPDATE dsgvo_request SET result_sha256 = decode(repeat('02', 32), 'hex'),
             result_prepared_at = now(), updated_at = now() WHERE id = '${id}';`),
  );

  await expect(haken).not.toBeChecked();
});

/** Ein offener Entwurf darf nach „Zurück“ keine neuere Fassung überschreiben. */
async function alterEntwurf(page: Page, bereich: string, andereSeite: string) {
  const { id, seite } = await eigenbeleg(page, bereich);
  await gotoReady(page, seite);
  await page.locator('[name="answer.recipient"]').fill('Alter Empfänger');

  await wegUndZurueck(
    page,
    () =>
      psql(`UPDATE client_assistance_case SET revision = revision + 1, updated_at = now(),
               answers = jsonb_set(answers, '{recipient}', '"Neuer Empfänger"') WHERE id = '${id}';`),
    andereSeite,
  );

  await expectServerActionResponse(page, () =>
    page.getByRole('button', { name: 'Entwurf speichern' }).click(),
  );
  expect(psql(`SELECT answers->>'recipient' FROM client_assistance_case WHERE id = '${id}';`)).toBe(
    'Neuer Empfänger',
  );
}

test('nach „Zurück“ überschreibt ein alter Entwurf keine neuere Fassung eines Eigenbelegs', async ({
  page,
}) => {
  await loginAsAdmin(page);
  await alterEntwurf(page, '/staff', '/staff/profile');
});

test('nach „Zurück“ überschreibt auch im Portal ein alter Entwurf keine neuere Fassung', async ({
  page,
}) => {
  const contact = ensurePortalContact(mustermann(), 'erika.muster@example.test');
  await loginAsContact(page, contact, 'Mustermann GmbH');
  await alterEntwurf(page, portalUrl('/portal'), portalUrl('/portal/settings'));
});

test('nach „Zurück“ gilt eine Prüfbestätigung nicht für eine andere Fassung', async ({ page }) => {
  test.setTimeout(90_000);
  await loginAsAdmin(page);
  const { seite } = await eigenbeleg(page);
  const einreichen = async (tab: Page, fassung: number, betrag: string) => {
    await gotoReady(tab, seite);
    await tab.locator('[name="answer.amount"]').fill(betrag);
    await tab.getByLabel('Ich bestätige die Richtigkeit meiner Angaben.').check();
    await tab.getByRole('button', { name: 'Einreichen', exact: true }).click();
    await expect(tab.getByText(new RegExp(`^V${fassung} · Eingereicht · `))).toBeVisible();
  };
  await einreichen(page, 2, '12,50');
  await gotoReady(page, seite);
  const pruefung = page.locator('form', { has: page.locator('select[name="decision"]') });
  await pruefung.locator('[name="note"]').fill('Fassung 2 geprüft');
  await pruefung.locator('[name="confirmed"]').check();

  await wegUndZurueck(page, async () => {
    const andere = await page.context().newPage();
    await gotoReady(andere, seite);
    const formular = andere.locator('form', { has: andere.locator('select[name="decision"]') });
    await formular.locator('select').selectOption('RETURNED');
    await formular.locator('[name="note"]').fill('Bitte berichtigen');
    await formular.locator('[name="confirmed"]').check();
    await expectServerActionResponse(andere, () =>
      formular.getByRole('button', { name: 'Prüfentscheidung protokollieren' }).click(),
    );
    await einreichen(andere, 4, '5000,00');
    await andere.close();
  });

  await expect(pruefung.locator('[name="revision"]')).toHaveValue('4');
  await expect(pruefung.locator('[name="confirmed"]')).not.toBeChecked();
});

test('nach „Zurück“ zeigt die Einwilligungserfassung, was sie speichert', async ({ page }) => {
  const clientId = ersteZeile(
    `INSERT INTO client (tenant_id, kind, name, updated_at)
     SELECT tenant_id, 'JURPERS', 'Beispiel Einwilligung GmbH', now()
       FROM staff_user WHERE email = ${sqlText(ADMIN_EMAIL)} RETURNING id;`,
  );
  psql(
    `INSERT INTO client_consent (tenant_id, client_id, notice_version, notice_snapshot, consents,
       source, signed_by_name)
     SELECT tenant_id, id, 4, 'Probe', '{"communication": {"phone": true}}'::jsonb, 'STAFF',
       'Max Mustermann' FROM client WHERE id = '${clientId}';`,
  );
  await loginAsAdmin(page);
  await gotoReady(page, `/staff/clients/${clientId}/privacy`);
  const formular = page.locator('form', { has: page.locator('[name="consentsJson"]') });
  const telefon = formular.getByRole('checkbox', { name: /telefon/i }).first();
  await expect(telefon).toBeChecked();
  await telefon.uncheck();

  await wegUndZurueck(page, () => undefined);

  const gesendet = JSON.parse(await formular.locator('[name="consentsJson"]').inputValue()) as {
    communication: { phone: boolean };
  };
  expect(await telefon.isChecked()).toBe(gesendet.communication.phone);
});
