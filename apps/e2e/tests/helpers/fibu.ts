// Gemeinsame Schritte der fibu-Specs (F6 der fibu-Anbindung, ADR 0016).
//
// Die Konsole spricht mit dem echten fibu-Dienst aus dem gepinnten Commit
// (scripts/fibu/e2e-dienst.sh im CI-Job e2e-paranoid). Fachdaten liegen in
// fibu; die Specs prüfen sie über die Oberfläche.
import { expect, type Browser, type Page, type TestInfo } from '@playwright/test';
import { ADMIN_PASSWORD, openStaffLogin } from './auth';
import { psql } from './postgres';

/** Erfasserin aus dem Dev-Seed (packages/db/seeds/fibu-e2e.ts), nur FIBU_BOOK. */
export const BOOKER_EMAIL = 'fibu.erfassung@taxtronik.local';
export const BOOKER_NAME = 'Erika Beispiel';
export const SETUP_MESSAGE = /^Buchhaltung eingerichtet: \d+ Konten angelegt\.$/;
const STAFF_SESSION_COOKIE_RE = /^__(?:Host-|Secure-)?taxtronik_staff_session$/;

export function sqlText(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** Heutiges Datum in Berlin (Vorgaben der Formulare richten sich danach). */
export function berlinToday(): { year: number; month: number; day: number; iso: string } {
  const iso = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [year, month, day] = iso.split('-').map(Number) as [number, number, number];
  return { year, month, day, iso };
}

/** Anmeldung an der Staff-Oberfläche; Prüferkonten landen auf `/staff/pruefer`. */
export async function loginAs(
  browser: Browser,
  email: string,
  { passwort = ADMIN_PASSWORD, ziel = '/staff/dashboard' } = {},
): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  expect(process.env['DEV_SKIP_TOTP'], 'Die fibu-Specs brauchen DEV_SKIP_TOTP=true').toBe('true');
  await openStaffLogin(page);
  await page.getByLabel('E-Mail').fill(email);
  await page.getByLabel('Passwort').fill(passwort);
  await Promise.all([
    page.waitForURL((url) => url.pathname === ziel, { waitUntil: 'commit' }),
    page.getByRole('button', { name: /^Weiter$/ }).click(),
  ]);
  await expect(page.locator('#main-content')).toBeVisible();
  const cookies = await context.cookies();
  expect(cookies.some((cookie) => STAFF_SESSION_COOKIE_RE.test(cookie.name))).toBe(true);
  return page;
}

/** Erneute Anmeldung im Entwicklungsmodus (DEV_SKIP_TOTP): Bestätigen ohne Faktor. */
export async function confirmStepUp(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog').filter({ hasText: 'Entwicklungsmodus' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Bestätigen' }).click();
  await expect(dialog).toHaveCount(0);
}

export async function snapshot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await testInfo.attach(name, {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });
}

/**
 * Fixture-Mandanten aus dem Dev-Seed (packages/db/seeds/fibu-e2e.ts):
 * zugelassen, Leitung und Erfasserin zuständig. fibu kennt nur zugelassene
 * Mandanten (Stammdatenabgleich, F5); eine GwG-Freigabe lässt sich per SQL
 * nicht anlegen, deshalb keine frischen Mandanten je Lauf.
 */
export const FIXTURE_CLIENTS = {
  buchung: { datevNo: '19993', name: 'Beispiel Buchhaltung GmbH' },
  einrichtung: { datevNo: '19994', name: 'Beispiel Einrichtung GmbH' },
  voranmeldung: { datevNo: '19995', name: 'Beispiel Voranmeldung GmbH' },
  anlagen: { datevNo: '19996', name: 'Beispiel Anlagen GmbH' },
  abschluss: { datevNo: '19997', name: 'Beispiel Abschluss GmbH' },
} as const;

export function fixtureClientId(fixture: keyof typeof FIXTURE_CLIENTS): string {
  const id = psql(
    `SELECT c.id FROM client c JOIN tenant t ON t.id = c.tenant_id WHERE t.slug = 'default' AND c.datev_no = ${sqlText(FIXTURE_CLIENTS[fixture].datevNo)};`,
  );
  expect(id, 'Fixture-Mandant aus dem Dev-Seed fehlt').toMatch(/^[0-9a-f-]{36}$/);
  return id;
}

/**
 * Monat des laufenden Berliner Jahres ohne Stapel dieses Mandanten, vom
 * aktuellen Monat rückwärts (Wiederholungsläufe). Gelesen aus der Stapelliste.
 */
export async function freeMonth(page: Page, clientId: string): Promise<string> {
  const today = berlinToday();
  await page.goto(`/staff/clients/${clientId}/fibu/buchungen`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // Nur die Stapeltabelle: Die Auswahl „Zeitraum“ des Formulars nennt jeden Monat.
  const tables = page.locator('#main-content table');
  const text = (await tables.count()) > 0 ? await tables.first().innerText() : '';
  for (let month = today.month; month >= 1; month -= 1) {
    const mm = String(month).padStart(2, '0');
    if (!text.includes(`01.${mm}.${today.year}`)) return `${today.year}-${mm}`;
  }
  throw new Error('Kein Monat mehr frei: Dev-Seed neu einspielen');
}

/** Voraussetzung, kein Prüfgegenstand: Buchhaltung einrichten, falls noch keine besteht. */
export async function ensureLedger(page: Page, clientId: string): Promise<void> {
  await page.goto(`/staff/clients/${clientId}/fibu`);
  await expect(page.getByRole('heading', { name: 'Übersicht' })).toBeVisible();
  if (await page.getByRole('button', { name: 'Buchhaltung einrichten' }).isVisible()) {
    await setupLedger(page, clientId);
  }
  await expect(page.getByText('Stapel im Entwurf')).toBeVisible();
}

/** Richtet die Buchhaltung über das Formular ein (erneute Anmeldung FIBU_SETTINGS). */
export async function setupLedger(
  page: Page,
  clientId: string,
  { erstesJahr }: { erstesJahr?: number } = {},
): Promise<void> {
  await page.goto(`/staff/clients/${clientId}/fibu`);
  await expect(page.getByRole('heading', { name: 'Übersicht' })).toBeVisible();
  const setup = page.getByRole('button', { name: 'Buchhaltung einrichten' });
  await expect(setup).toBeVisible();
  if (erstesJahr !== undefined) {
    await page.getByLabel('Erstes Wirtschaftsjahr').fill(String(erstesJahr));
  }
  await page.getByLabel('Beraternummer').fill('29098');
  await page.getByLabel('Mandantennummer').fill('55555');
  await setup.click();
  await confirmStepUp(page);
  await expect(page.getByText('Stapel im Entwurf')).toBeVisible();
  await expect(setup).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: SETUP_MESSAGE })).toBeVisible();
}

/** Legt den Stapel eines Monats (`JJJJ-MM`) an; danach steht die Seite im Stapel. */
export async function stapelAnlegen(page: Page, basis: string, monat: string): Promise<void> {
  await page.goto(`${basis}/buchungen`);
  await page.getByRole('combobox', { name: /^Zeitraum/ }).selectOption(monat);
  await Promise.all([
    page.waitForURL(new RegExp(`${basis}/buchungen/[0-9a-f-]{36}$`)),
    page.getByRole('button', { name: 'Stapel anlegen' }).click(),
  ]);
}

/**
 * Erteilt am Bereich „Prüfung“ einen bis heute gültigen Zugang für ein neues Prüferkonto
 * und gibt dessen erstes Passwort zurück.
 */
export async function prueferzugangErteilen(
  page: Page,
  basis: string,
  zugang: { email: string; name: string; von: string; bis: string; umfang: readonly string[] },
): Promise<string> {
  await page.goto(`${basis}/pruefung`);
  await page.getByLabel('E-Mail-Adresse des Prüfers').fill(zugang.email);
  await page.getByLabel('Name des Prüfers').fill(zugang.name);
  await page.getByLabel('Prüfungszeitraum von').fill(zugang.von);
  await page.getByLabel('bis', { exact: true }).fill(zugang.bis);
  for (const art of zugang.umfang) await page.getByLabel(art, { exact: true }).check();
  await page.getByLabel('Gültig bis einschließlich').fill(berlinToday().iso);
  await page.getByLabel('Grund und Prüfungsanordnung').fill(`Prüfungsanordnung ${zugang.name}`);
  await page.getByRole('button', { name: 'Prüferzugang erteilen' }).click();
  await confirmStepUp(page);
  const hinweis = page
    .getByRole('status')
    .filter({ hasText: `Erstes Passwort für ${zugang.email}` });
  return (await hinweis.locator('code').innerText()).trim();
}

export interface Zeile {
  konto: string;
  soll?: string;
  haben?: string;
  schluessel?: string;
}

/** Erfasst eine zum Zahlungstag bezahlte Buchung im offenen Stapel. */
export async function erfasse(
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

/** Gibt den offenen Stapel zur Prüfung und schreibt ihn fest (Selbstfreigabe der Leitung). */
export async function stapelFestschreiben(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Zur Prüfung geben' }).click();
  await expect(page.getByText('Der Stapel ist jetzt in Prüfung.')).toBeVisible();
  await page.getByRole('button', { name: 'Festschreiben' }).click();
  await page
    .getByRole('dialog')
    .filter({ hasText: 'endgültig festschreiben' })
    .getByRole('button', { name: 'Festschreiben' })
    .click();
  await confirmStepUp(page);
  await expect(page.getByText(/Der Stapel ist festgeschrieben: \d+ Journalnummer/)).toBeVisible();
}
