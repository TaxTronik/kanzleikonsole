// Fachkatalog: DOC-UPLOAD-JOURNAL-001, REQ-LIFECYCLE-001, ACCESS-NOTIFICATION-RECIPIENT-001
//
// Ein Mandant beantwortet eine Anforderung mit einer Datei, die ClamAV erst danach abweist. Der
// Worker läuft echt: Portal und Kanzlei zeigen den Stand an der Antwort, und die Kanzlei erhält
// einen Hinweis, der dorthin führt. Die Anforderung öffnet sich nicht von selbst wieder; das Portal
// nennt sie bis dahin nicht erledigt. Öffnet die Kanzlei sie, meldet sich die nächste Antwort neu.
// Dasselbe gilt für die Datei eines abgegebenen Formulars; Schließen erledigt den Hinweis ebenso.
// Vor der Abgabe sieht nur der Mandant die Abweisung, und mit der Datei gibt er das Formular nicht ab.
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { portalUrl } from './helpers/adressen';
import { ADMIN_EMAIL } from './helpers/auth';
import { createEicarBuffer } from './helpers/eicar';
import { FIXTURE_CLIENTS, fixtureClientId, loginAs, snapshot, sqlText } from './helpers/fibu';
import { gotoReady } from './helpers/page-ready';
import { ensurePortalContact, loginAsContact } from './helpers/portal-auth';
import { psql } from './helpers/postgres';

const MANDANT = FIXTURE_CLIENTS.einrichtung.name;

/** Offene Anforderung, gestellt von der Person, die den Hinweis erhalten soll. */
function neueAnforderung(mandant: string, titel: string): string {
  return psql(
    `INSERT INTO request (tenant_id, client_id, title, description, created_by_staff, updated_at)
     SELECT c.tenant_id, c.id, ${sqlText(titel)}, 'Bitte senden Sie die Belege.', s.id, now()
       FROM client c JOIN staff_user s ON s.tenant_id = c.tenant_id AND s.email = ${sqlText(ADMIN_EMAIL)}
      WHERE c.id = ${sqlText(mandant)}
     RETURNING id;`,
  ).split(/\s/)[0]!;
}

/**
 * Mit einem Formular beantwortet, dessen Datei nie im Eingang ankam: Der Worker weist sie ab,
 * sobald der nächste Upload ihn anstößt. Hochgeladen stünde das Ergebnis womöglich schon vor dem
 * Absenden fest.
 */
function beantworteMitFormular(anforderung: string): string {
  const [vorlage, formular, dokument] = [randomUUID(), randomUUID(), randomUUID()];
  const ausAnforderung = `FROM request r WHERE r.id = ${sqlText(anforderung)}`;
  psql(`
    INSERT INTO form_template (id, tenant_id, name, created_by_staff, updated_at)
    SELECT '${vorlage}', r.tenant_id, 'Fragebogen zur Probe ${vorlage}', r.created_by_staff, now()
      ${ausAnforderung};
    INSERT INTO form_field (template_id, position, key, label, type)
    VALUES ('${vorlage}', 0, 'nachweis', 'Nachweis', 'FILE');
    INSERT INTO form_submission (id, tenant_id, client_id, template_id, request_id, name,
                                 created_by_staff, updated_at)
    SELECT '${formular}', r.tenant_id, r.client_id, '${vorlage}', r.id, 'Fragebogen zur Probe',
           r.created_by_staff, now()
      ${ausAnforderung};
    INSERT INTO document (id, tenant_id, client_id, title, classification, mime_type, origin,
                          shared_with_client_at, form_submission_id, form_field_key, updated_at)
    SELECT '${dokument}', r.tenant_id, r.client_id, 'nachweis-probe.pdf', 'GENERAL',
           'application/pdf', 'PORTAL_UPLOAD', now(), '${formular}', 'nachweis', now()
      ${ausAnforderung};
    UPDATE form_submission
       SET status = 'SUBMITTED', submitted_at = now(),
           answers = '{"nachweis": {"documentId": "${dokument}", "fileName": "nachweis-probe.pdf"}}'
     WHERE id = '${formular}';
    UPDATE request SET status = 'RESPONDED', form_submission_id = '${formular}'
     WHERE id = ${sqlText(anforderung)};
    INSERT INTO document_version (document_id, version_no, storage_bucket, storage_key, sha256,
                                  size_bytes, created_by_id, created_at)
    SELECT '${dokument}', 1, 'general', 'tenants/' || r.tenant_id || '/none/2026/01/${dokument}.pdf',
           sha256('fehlt'), 5, r.created_by_staff, now() - interval '1 day'
      ${ausAnforderung};`);
  return formular;
}

/** Arten der ungelesenen Hinweise an einer Anforderung oder einem Formular. */
const offeneHinweise = (vorgang: string) =>
  psql(
    `SELECT coalesce(string_agg(DISTINCT kind::text, ',' ORDER BY kind::text), '-') FROM notification
      WHERE resource_id = ${sqlText(vorgang)} AND read_at IS NULL;`,
  );

test('Eine nach der Antwort abgewiesene Datei fällt Mandant und Kanzlei auf', async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const mandant = fixtureClientId('einrichtung');
  const anforderung = neueAnforderung(mandant, 'Belege zur Probe');
  const mitFormular = neueAnforderung(mandant, 'Fragebogen zur Probe');
  const formular = beantworteMitFormular(mitFormular);
  const kontakt = ensurePortalContact(mandant, 'abgewiesene-datei@beispiel.test');

  const portal = await browser.newContext();
  const seite = await portal.newPage();
  await loginAsContact(seite, kontakt, MANDANT);
  await gotoReady(
    seite,
    portalUrl(`/portal/requests/${anforderung}`),
    seite.getByRole('button', { name: 'Antwort senden' }),
  );
  await seite.getByRole('textbox').fill('Anbei die Belege.');
  await seite.locator('input[type="file"]').setInputFiles({
    name: 'belege-probe.txt',
    mimeType: 'text/plain',
    buffer: createEicarBuffer(),
  });
  await seite.getByRole('button', { name: 'Antwort senden' }).click();

  // Die Seite lädt sich nach, solange die Prüfung läuft.
  const antwort = seite.getByText(/^Beigefügtes Dokument: belege-probe\.txt/);
  await expect(antwort).toBeVisible({ timeout: 30_000 });
  await expect(antwort).toContainText('Virenprüfung nicht bestanden', { timeout: 90_000 });
  const abgewiesen = seite.getByText(
    /^Ihre Datei wurde abgewiesen und liegt nicht vor\. .+ ist informiert und meldet sich bei Ihnen/,
  );
  await expect(abgewiesen).toBeVisible();
  await expect(seite.getByText('Diese Anforderung ist abgeschlossen.')).toHaveCount(0);
  await snapshot(seite, testInfo, '1-portal');
  await expect.poll(() => offeneHinweise(formular), { timeout: 30_000 }).toBe('UPLOAD_REJECTED');
  await gotoReady(seite, portalUrl(`/portal/requests/${mitFormular}`));
  await expect(abgewiesen).toBeVisible();
  await expect(seite.getByText('Diese Anforderung ist abgeschlossen.')).toHaveCount(0);
  await snapshot(seite, testInfo, '1a-portal-formular');
  await gotoReady(seite, portalUrl('/portal/dashboard'));
  const eintraege = seite.getByRole('listitem').filter({ has: abgewiesen });
  for (const id of [anforderung, mitFormular]) {
    await expect(eintraege.locator(`a[href="/portal/requests/${id}"]`)).toBeVisible();
  }
  await expect(seite.getByText(/Aktuell ist nichts offen/)).toHaveCount(0);
  await snapshot(seite, testInfo, '1b-portal-uebersicht');

  const kanzlei = await loginAs(browser, ADMIN_EMAIL);
  await gotoReady(kanzlei, '/staff/notifications');
  const hinweis = kanzlei
    .getByRole('listitem')
    .filter({ hasText: `Datei abgewiesen — ${MANDANT}` })
    .filter({ has: kanzlei.locator(`a[href="/staff/requests/${anforderung}"]`) });
  await expect(hinweis).toBeVisible();
  await expect(hinweis).not.toContainText('belege-probe');
  await snapshot(kanzlei, testInfo, '2-hinweis');

  await gotoReady(kanzlei, `/staff/requests/${anforderung}`);
  await expect(kanzlei.getByText(/^Dokument: belege-probe\.txt/)).toContainText(
    'Virenprüfung nicht bestanden',
  );
  await snapshot(kanzlei, testInfo, '3-anforderung');
  expect(psql(`SELECT status FROM request WHERE id = ${sqlText(anforderung)};`)).toBe('RESPONDED');

  expect(offeneHinweise(anforderung)).toBe('REQUEST_RESPONDED,UPLOAD_REJECTED');
  const oeffnen = kanzlei.getByRole('button', { name: 'Anforderung wieder öffnen' });
  await oeffnen.click();
  await expect(oeffnen).toHaveCount(0);
  expect(offeneHinweise(anforderung)).toBe('-');
  await gotoReady(
    seite,
    portalUrl(`/portal/requests/${anforderung}`),
    seite.getByRole('button', { name: 'Antwort senden' }),
  );
  await expect(abgewiesen).toHaveCount(0);
  await seite.getByRole('textbox').fill('Die Belege stehen jetzt hier im Text.');
  await seite.getByRole('button', { name: 'Antwort senden' }).click();
  await expect(seite.getByText('Diese Anforderung ist abgeschlossen.')).toBeVisible();
  await expect.poll(() => offeneHinweise(anforderung)).toBe('REQUEST_RESPONDED');

  // Beim Formular führt der Hinweis zur Abgabe, denn dort steht die Datei.
  const abgabe = `/staff/forms/submissions/${formular}`;
  await gotoReady(kanzlei, '/staff/notifications');
  await expect(kanzlei.locator(`a[href="${abgabe}"]`).first()).toBeVisible();
  await gotoReady(kanzlei, abgabe);
  await expect(kanzlei.getByText('nachweis-probe.pdf')).toContainText(
    'Virenprüfung nicht bestanden',
  );
  await snapshot(kanzlei, testInfo, '4-kanzlei-formular');
  await gotoReady(kanzlei, `/staff/requests/${mitFormular}`);
  const schliessen = kanzlei.getByRole('button', { name: 'Anforderung schließen' });
  await schliessen.click();
  await expect(schliessen).toHaveCount(0);
  expect(offeneHinweise(formular)).toBe('-');

  await portal.close();
  await kanzlei.context().close();
});

test('Vor der Abgabe sieht nur der Mandant, dass seine Datei abgewiesen ist', async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const mandant = fixtureClientId('einrichtung');
  const anforderung = neueAnforderung(mandant, 'Fragebogen in Arbeit');
  const [vorlage, formular] = [randomUUID(), randomUUID()];
  const ausAnforderung = `FROM request r WHERE r.id = ${sqlText(anforderung)}`;
  psql(`
    INSERT INTO form_template (id, tenant_id, name, created_by_staff, updated_at)
    SELECT '${vorlage}', r.tenant_id, 'Fragebogen in Arbeit ${vorlage}', r.created_by_staff, now()
      ${ausAnforderung};
    INSERT INTO form_field (template_id, position, key, label, type)
    VALUES ('${vorlage}', 0, 'nachweis', 'Nachweis', 'FILE');
    INSERT INTO form_submission (id, tenant_id, client_id, template_id, request_id, name,
                                 created_by_staff, updated_at)
    SELECT '${formular}', r.tenant_id, r.client_id, '${vorlage}', r.id, 'Fragebogen in Arbeit',
           r.created_by_staff, now()
      ${ausAnforderung};
    UPDATE request SET form_submission_id = '${formular}' WHERE id = ${sqlText(anforderung)};`);
  const kontakt = ensurePortalContact(mandant, 'abgewiesene-datei@beispiel.test');

  const portal = await browser.newContext();
  const seite = await portal.newPage();
  await loginAsContact(seite, kontakt, MANDANT);
  const absenden = seite.getByRole('button', { name: 'Absenden', exact: true });
  await gotoReady(seite, portalUrl(`/portal/forms/${formular}`), absenden);
  await seite.locator('input[type="file"]').setInputFiles({
    name: 'nachweis-probe.txt',
    mimeType: 'text/plain',
    buffer: createEicarBuffer(),
  });
  await expect(seite.getByText('nachweis-probe.txt').first()).toBeVisible({ timeout: 30_000 });
  await expect(seite.getByText('Virenprüfung nicht bestanden')).toBeVisible({ timeout: 90_000 });
  await snapshot(seite, testInfo, '1-portal-abgewiesen');

  await absenden.click();
  await seite.getByRole('dialog').getByRole('button', { name: 'Absenden', exact: true }).click();
  await expect(
    seite.getByText('hat die Virenprüfung nicht bestanden. Bitte entfernen Sie die Datei.'),
  ).toBeVisible();
  await snapshot(seite, testInfo, '2-portal-absenden');

  const status = `SELECT status FROM form_submission WHERE id = '${formular}';`;
  expect(['PENDING', 'DRAFT']).toContain(psql(status));
  expect(offeneHinweise(formular)).toBe('-');
  expect(offeneHinweise(anforderung)).toBe('-');
  await portal.close();
});
