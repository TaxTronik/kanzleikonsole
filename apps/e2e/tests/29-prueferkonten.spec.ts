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
//
// FP-A9-14, FP-A9-08: Die Prüferansicht zeigt nur, was die Freigabe umfasst. Der
// zweite Fall geht den ganzen Weg gegen den echten fibu-Dienst: Freigabe mit
// neuem Prüferkonto, Anmeldung mit dem ersten Passwort, Lesen nur der
// Umsatzsteuer, Widerruf bei offener Sitzung. Er bucht beim Mandanten „Beispiel
// Einrichtung GmbH“ (den 25-fibu.spec.ts vorher einrichtet), weil jeder Fall
// einen freien Monat des laufenden Jahres braucht und es im Januar nur einen gibt.
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_EMAIL } from './helpers/auth';
import {
  BOOKER_EMAIL,
  berlinToday,
  confirmStepUp,
  ensureLedger,
  FIXTURE_CLIENTS,
  fixtureClientId,
  freeMonth,
  loginAs,
  snapshot,
  sqlText,
} from './helpers/fibu';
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

interface Zeile {
  konto: string;
  soll?: string;
  haben?: string;
  schluessel?: string;
}

/** Erfasst eine zum Zahlungstag bezahlte Buchung im offenen Stapel. */
async function erfasse(
  page: Page,
  beleg: string,
  tag: string,
  text: string,
  zeilen: readonly Zeile[],
): Promise<void> {
  await page.getByRole('button', { name: 'Manuelle Buchung' }).click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Manuelle Buchung' });
  await dialog.getByLabel('Belegnummer').fill(beleg);
  for (const feld of ['Buchungsdatum', 'Belegdatum', 'Leistungsdatum']) {
    await dialog.getByLabel(feld).fill(tag);
  }
  await dialog.getByRole('combobox', { name: /^EÜR-Wirkung/ }).selectOption('PAYMENT');
  await dialog.getByRole('textbox', { name: 'Zahlungstag' }).fill(tag);
  await dialog.getByLabel('Buchungstext').fill(text);
  for (const [index, zeile] of zeilen.entries()) {
    const nummer = index + 1;
    if (nummer > 2) await dialog.getByRole('button', { name: 'Zeile hinzufügen' }).click();
    await dialog.getByLabel(`Konto Zeile ${nummer}`).fill(zeile.konto);
    if (zeile.soll) await dialog.getByLabel(`Soll Zeile ${nummer}`).fill(zeile.soll);
    if (zeile.haben) await dialog.getByLabel(`Haben Zeile ${nummer}`).fill(zeile.haben);
    if (zeile.schluessel) {
      await dialog.getByLabel(`Steuerschlüssel Zeile ${nummer}`).selectOption(zeile.schluessel);
    }
  }
  await dialog.getByRole('button', { name: 'Buchung erfassen' }).click();
  await expect(page.getByText(`Buchung ${beleg} erfasst.`)).toBeVisible();
}

/** Erlös mit Umsatzsteuer und Versicherung ohne, in einem festgeschriebenen Stapel. */
async function bucheUndSchreibeFest(page: Page, basis: string, monat: string): Promise<void> {
  const tag = `${monat}-01`;
  await page.goto(`${basis}/buchungen`);
  await page.getByRole('combobox', { name: /^Zeitraum/ }).selectOption(monat);
  await Promise.all([
    page.waitForURL(new RegExp(`${basis}/buchungen/[0-9a-f-]{36}$`)),
    page.getByRole('button', { name: 'Stapel anlegen' }).click(),
  ]);
  await erfasse(page, `PR-${monat}-USt`, tag, 'Beratungsleistung Beispiel GmbH', [
    { konto: '1200', soll: '1190,00' },
    { konto: '8400', haben: '1000,00', schluessel: '3' },
    { konto: '1776', haben: '190,00' },
  ]);
  await erfasse(page, `PR-${monat}-VS`, tag, 'Betriebshaftpflicht', [
    { konto: '4360', soll: '300,00' },
    { konto: '1200', haben: '300,00' },
  ]);
  await page.getByRole('button', { name: 'Zur Prüfung geben' }).click();
  await expect(page.getByText('Der Stapel ist jetzt in Prüfung.')).toBeVisible();
  await page.getByRole('button', { name: 'Festschreiben' }).click();
  await page
    .getByRole('dialog')
    .filter({ hasText: 'endgültig festschreiben' })
    .getByRole('button', { name: 'Festschreiben' })
    .click();
  await confirmStepUp(page);
  await expect(page.getByText(/Der Stapel ist festgeschrieben: 2 Journalnummer/)).toBeVisible();
}

test.describe('Prüferansicht gegen den fibu-Dienst (FP-A9-14, FP-A9-08)', () => {
  test.setTimeout(300_000);

  test('Freigabe nur für die Umsatzsteuer: nichts anderes sichtbar, nach dem Widerruf gar nichts', async ({
    browser,
  }, testInfo) => {
    const { name: mandant } = FIXTURE_CLIENTS.einrichtung;
    const clientId = fixtureClientId('einrichtung');
    const basis = `/staff/clients/${clientId}/fibu`;
    const lauf = `${Date.now()}`;
    const email = `pruefung-${lauf}@finanzamt.example`;

    const leitung = await loginAs(browser, ADMIN_EMAIL);
    await ensureLedger(leitung, clientId);
    const monat = await freeMonth(leitung, clientId);
    await bucheUndSchreibeFest(leitung, basis, monat);

    // 1. Freigabe über einen Tag des Monats, nur Umsatzsteuer; das Prüferkonto entsteht dabei.
    await leitung.goto(`${basis}/pruefung`);
    await leitung.getByLabel('E-Mail-Adresse des Prüfers').fill(email);
    await leitung.getByLabel('Name des Prüfers').fill(`Anna Muster ${lauf}`);
    await leitung.getByLabel('Prüfungszeitraum von').fill(`${monat}-01`);
    await leitung.getByLabel('bis', { exact: true }).fill(`${monat}-01`);
    await leitung.getByLabel('Umsatzsteuer-Voranmeldung', { exact: true }).check();
    await leitung.getByLabel('Gültig bis einschließlich').fill(berlinToday().iso);
    await leitung.getByLabel('Grund und Prüfungsanordnung').fill(`Prüfungsanordnung ${lauf}`);
    await leitung.getByRole('button', { name: 'Prüferzugang erteilen' }).click();
    await confirmStepUp(leitung);
    const hinweis = leitung.getByRole('status').filter({ hasText: `Erstes Passwort für ${email}` });
    const passwort = (await hinweis.locator('code').innerText()).trim();

    // 2. Der Prüfer sieht seine Freigabe und darin nur die Buchung mit Umsatzsteuer.
    const pruefer = await loginAs(browser, email, { passwort, ziel: '/staff/pruefer' });
    await pruefer.getByRole('link', { name: mandant, exact: true }).click();
    await expect(pruefer.getByRole('heading', { name: `${mandant}: Übersicht` })).toBeVisible();
    const freigabe = new URL(pruefer.url()).pathname;
    const inhalt = pruefer.locator('#main-content');
    await expect(
      inhalt.getByRole('link', { name: 'Festgeschriebene Buchungen 1', exact: true }),
    ).toBeVisible();
    await pruefer.goto(`${freigabe}/journal`);
    await expect(inhalt).toContainText('1 Buchungen · Seite 1 von 1');
    await expect(inhalt).toContainText(`PR-${monat}-USt`);
    await expect(inhalt).not.toContainText(`PR-${monat}-VS`);
    await snapshot(pruefer, testInfo, '3-prueferansicht-journal');
    await pruefer.goto(`${freigabe}/konten`);
    await expect(inhalt.getByRole('link', { name: '8400', exact: true })).toBeVisible();
    await expect(inhalt).not.toContainText('4360');
    // Das Bankkonto zählt nur die sichtbare Buchung, nicht die Versicherung.
    await inhalt.getByRole('link', { name: '1200', exact: true }).click();
    await expect(inhalt).toContainText('1 Buchungszeilen · Seite 1 von 1');
    await expect(inhalt).not.toContainText('Betriebshaftpflicht');
    await expect(inhalt).not.toContainText('300,00');
    await snapshot(pruefer, testInfo, '4-prueferansicht-kontoblatt');
    for (const [bereich, anzahl] of [
      ['belege', '0 Belege · Seite 1 von 1'],
      ['exporte', '0 Exporte · Seite 1 von 1'],
    ] as const) {
      await pruefer.goto(`${freigabe}/${bereich}`);
      await expect(inhalt.getByText(anzahl, { exact: true })).toBeVisible();
      await expect(inhalt.getByRole('table')).toHaveCount(0);
    }

    // 3. Widerruf bei offener Sitzung: Seite und Liste zeigen sofort nichts mehr.
    await leitung.reload();
    const eintrag = leitung.getByRole('listitem').filter({ hasText: email });
    await eintrag.getByLabel('Grund des Widerrufs').fill('Prüfung abgeschlossen');
    await eintrag.getByRole('button', { name: 'Widerrufen' }).click();
    await confirmStepUp(leitung);
    await expect(eintrag.getByText(/^Widerrufen am /)).toBeVisible();
    for (const bereich of ['', '/journal', '/konten', '/belege', '/exporte']) {
      const antwort = await pruefer.goto(`${freigabe}${bereich}`);
      expect(antwort?.status(), bereich || 'Übersicht').toBe(404);
      await expect(inhalt.getByRole('heading', { name: 'Kein Zugang' })).toBeVisible();
      await expect(inhalt).not.toContainText(mandant);
    }
    await pruefer.goto('/staff/pruefer');
    await expect(inhalt).toContainText('Zurzeit gilt keine Freigabe für Ihr Konto.');
    await pruefer.context().close();
    await leitung.context().close();
  });
});
