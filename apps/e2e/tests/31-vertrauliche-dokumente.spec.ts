// Fachkatalog: ACCESS-INTERNAL-DOCUMENT-001
//
// Vertrauliche Dokumente ohne Mandant mit zwei angemeldeten Personen: Die Leitung legt
// in „Kanzlei-intern“ eines vertraulich ab, die Mitarbeiterin findet es nirgends. Nach
// dem Aufheben sieht und bestätigt sie es, nach dem erneuten Kennzeichnen ist es für sie
// wieder verschwunden. Jede Rolle, Zwischenstände und die Ablehnungen prüft
// apps/web/…/documents/__tests__/vertraulich-db.test.ts.
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_EMAIL } from './helpers/auth';
import { BOOKER_EMAIL, loginAs, snapshot, sqlText } from './helpers/fibu';
import { expectServerActionResponse } from './helpers/page-ready';
import { psql } from './helpers/postgres';

const LISTE = '/staff/documents?type=INTERNAL';
const HINWEIS = 'Nur Admin und Partner sehen dieses Dokument';
const KENNZEICHNEN = 'Als vertraulich kennzeichnen (nur Admin und Partner)';
const AUFHEBEN = 'Vertraulichkeit aufheben';

async function oeffneListe(page: Page): Promise<void> {
  await page.goto(LISTE);
  await expect(page.getByPlaceholder('In diesem Ordner suchen…')).toBeVisible();
}

test('Vertraulich abgelegt sieht ein Dokument nur die Leitung, bis sie das Kennzeichen aufhebt', async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const titel = `Protokoll Beispiel ${Date.now()}`;

  const leitung = await loginAs(browser, ADMIN_EMAIL);
  await oeffneListe(leitung);
  await leitung.getByRole('button', { name: 'Hochladen', exact: true }).first().click();
  const dialog = leitung.getByRole('dialog', { name: 'Dokument hochladen' });
  await dialog.getByLabel('Datei', { exact: true }).setInputFiles({
    name: 'protokoll.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Nur für die Leitung.'),
  });
  await dialog.getByLabel('Titel').fill(titel);
  await dialog.getByRole('checkbox', { name: /^Vertraulich/ }).check();
  await snapshot(leitung, testInfo, '1-hochladen');
  await dialog.getByRole('button', { name: 'Hochladen', exact: true }).click();
  await expect(dialog).toHaveCount(0, { timeout: 60_000 });

  const [id, vertraulich] = psql(
    `SELECT d.id, d.vertraulich FROM document d JOIN tenant t ON t.id = d.tenant_id
      WHERE t.slug = 'default' AND d.title LIKE ${sqlText(`${titel}%`)};`,
  ).split('|');
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  expect(vertraulich).toBe('t');
  const zeile = leitung.locator(`[data-document-id="${id}"]`);
  await expect(zeile.getByTitle(HINWEIS)).toBeVisible();
  await snapshot(leitung, testInfo, '2-liste-der-leitung');

  const mitarbeiterin = await loginAs(browser, BOOKER_EMAIL);
  const eintrag = mitarbeiterin.locator(`[data-document-id="${id}"]`);
  const download = async () =>
    (await mitarbeiterin.request.get(`/api/staff/documents/${id}/download`)).status();
  const verborgen = async () => {
    await oeffneListe(mitarbeiterin);
    await expect(eintrag).toHaveCount(0);
    await mitarbeiterin.goto(`${LISTE}&q=${encodeURIComponent(titel)}`);
    await expect(mitarbeiterin.getByPlaceholder('In diesem Ordner suchen…')).toHaveValue(titel);
    await expect(eintrag).toHaveCount(0);
    await mitarbeiterin.goto(`/staff/documents/${id}`);
    await expect(
      mitarbeiterin.getByRole('heading', { name: 'Seite nicht gefunden' }),
    ).toBeVisible();
    await expect(mitarbeiterin.getByText(titel)).toHaveCount(0);
    expect(await download()).toBe(404);
  };
  await verborgen();

  // Aufheben macht das Dokument für alle sichtbar und fragt deshalb nach.
  await zeile.getByTitle(AUFHEBEN).click();
  const rueckfrage = leitung.getByRole('dialog', { name: 'Vertraulichkeit aufheben?' });
  await snapshot(leitung, testInfo, '3-rueckfrage');
  await rueckfrage.getByRole('button', { name: 'Aufheben', exact: true }).click();
  await expect(rueckfrage).toHaveCount(0);
  await expect(zeile.getByTitle(HINWEIS)).toHaveCount(0);

  await oeffneListe(mitarbeiterin);
  await expect(eintrag).toBeVisible();
  await expect(eintrag.getByTitle(KENNZEICHNEN)).toHaveCount(0);
  expect(await download()).toBe(200);
  await mitarbeiterin.goto(`/staff/documents/${id}`);
  await expectServerActionResponse(mitarbeiterin, () =>
    mitarbeiterin.getByRole('button', { name: 'Empfang bestätigen' }).click(),
  );
  // Der Knopf zeigt den neuen Stand schon vor der Antwort; erst neu geladen ist es der gespeicherte.
  await mitarbeiterin.reload();
  await expect(mitarbeiterin.getByText('Empfang bestätigt', { exact: true })).toBeVisible();

  await zeile.getByTitle(KENNZEICHNEN).click();
  await expect(zeile.getByTitle(HINWEIS)).toBeVisible();
  await verborgen();

  await mitarbeiterin.context().close();
  await leitung.context().close();
});
