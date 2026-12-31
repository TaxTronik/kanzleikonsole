// Fachkatalog: DOC-PORTAL-SHARING-001, POA-SIGNING-SNAPSHOT-001
//
// Die CSP einer Datei kommt vom Route Handler und erreicht den Browser: Text läuft im `sandbox`,
// PDF und Bild ohne, aber ohne Skripte. PDF-Vorschau, Bildvorschau und das Dokument zum
// Signaturlink bleiben dabei sichtbar. Alle Wege prüft apps/web/src/__tests__/datei-routen-csp.test.ts.
import { randomUUID } from 'node:crypto';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { portalUrl } from './helpers/adressen';
import { ADMIN_EMAIL } from './helpers/auth';
import { chooseClient } from './helpers/client-combobox';
import { FIXTURE_CLIENTS, loginAs, snapshot, sqlText } from './helpers/fibu';
import { gotoReady } from './helpers/page-ready';
import { fetchMailLink } from './helpers/portal-auth';
import { psql } from './helpers/postgres';

// Nur das vollständige Chromium hat einen PDF-Viewer.
test.use({ channel: 'chromium' });

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
    '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R' +
    '/Resources<</Font<</F1 5 0 R>>>>>>endobj\n' +
    '4 0 obj<</Length 52>>stream\nBT /F1 24 Tf 40 100 Td (Beispiel zur Probe) Tj ET  \nendstream endobj\n' +
    '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n',
  'latin1',
);
/** Ein roter Bildpunkt. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
  'base64',
);
const TEXT = Buffer.from('<script>document.title = "ausgeführt"</script>');
const OHNE_SKRIPTE = /^default-src 'none'; style-src 'unsafe-inline';/;

async function hochladen(page: Page, name: string, mimeType: string, buffer: Buffer) {
  await gotoReady(page, '/staff/documents?type=INTERNAL');
  await page.getByRole('button', { name: 'Hochladen', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Dokument hochladen' });
  const titel = `Vorschau ${randomUUID()}`;
  await dialog.getByLabel('Datei', { exact: true }).setInputFiles({ name, mimeType, buffer });
  await dialog.getByLabel('Titel').fill(titel);
  await dialog.getByRole('button', { name: 'Hochladen', exact: true }).click();
  await expect(dialog).toHaveCount(0, { timeout: 60_000 });
  const id = psql(`SELECT id FROM document WHERE title LIKE ${sqlText(`${titel}%`)};`);
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  return id;
}

/** Vorschau eines Dokuments auf seiner Seite; die CSP der ausgelieferten Bytes. */
async function vorschau(page: Page, id: string): Promise<string | undefined> {
  await gotoReady(page, `/staff/documents/${id}`);
  const antwort = page.waitForResponse((r) => r.url().endsWith(`/${id}/preview-url?stream=1`));
  await page.getByTitle('Vorschau').first().click();
  return (await antwort).headers()['content-security-policy'];
}

/** Der PDF-Viewer reicht dem Test eine eigene Antwort weiter, deshalb ein zweiter Abruf. */
async function pdfCsp(context: BrowserContext, pfad: string): Promise<string | undefined> {
  const antwort = await context.request.get(pfad);
  expect(antwort.status()).toBe(200);
  expect(antwort.headers()['content-type']).toBe('application/pdf');
  return antwort.headers()['content-security-policy'];
}

const zeigtPdf = (page: Page) =>
  expect
    .poll(() => page.frames().some((frame) => frame.url().startsWith('chrome-extension://')))
    .toBe(true);

test('Vorschauen kommen mit ihrer eigenen CSP an und bleiben sichtbar', async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const page = await loginAs(browser, ADMIN_EMAIL);

  const text = await hochladen(page, 'notiz.txt', 'text/plain', TEXT);
  expect(await vorschau(page, text)).toBe('sandbox');
  await expect(page.getByText('<script>document.title')).toBeVisible();
  await snapshot(page, testInfo, '1-text');
  await page.goto(`/api/staff/documents/${text}/preview-url?stream=1`);
  // Eigene, undurchsichtige Herkunft: kein Zugriff auf Cookies und Speicher der Anwendung.
  expect(await page.evaluate(() => self.origin)).toBe('null');
  await expect(page).not.toHaveTitle('ausgeführt');

  const bild = await hochladen(page, 'bild.png', 'image/png', PNG);
  expect(await vorschau(page, bild)).toMatch(OHNE_SKRIPTE);
  await expect
    .poll(() =>
      page
        .getByRole('dialog')
        .locator('img')
        .evaluate((img) => (img as HTMLImageElement).naturalWidth),
    )
    .toBe(1);
  await snapshot(page, testInfo, '2-bild');

  const pdf = await hochladen(page, 'beispiel.pdf', 'application/pdf', PDF);
  await vorschau(page, pdf);
  await zeigtPdf(page);
  await page.waitForTimeout(1500);
  await snapshot(page, testInfo, '3-pdf');
  const pdfPfad = `/api/staff/documents/${pdf}/preview-url?stream=1`;
  expect(await pdfCsp(page.context(), pdfPfad)).toMatch(OHNE_SKRIPTE);

  // Auch eine Ablehnung trägt eine CSP.
  const fehlt = await page.request.get(`/api/staff/documents/${randomUUID()}/preview-url?stream=1`);
  expect(fehlt.status()).toBe(404);
  expect(fehlt.headers()['content-security-policy']).toMatch(OHNE_SKRIPTE);
  await page.context().close();
});

test('Das Dokument zum Signaturlink bleibt vor der Unterschrift lesbar', async ({
  browser,
  request,
}, testInfo) => {
  test.setTimeout(180_000);
  const email = `unterzeichnung-${randomUUID().slice(0, 8)}@beispiel.test`;
  const page = await loginAs(browser, ADMIN_EMAIL);
  await gotoReady(page, '/staff/poa/new', page.locator('#clientId'));
  await chooseClient(page, page.locator('#clientId'), FIXTURE_CLIENTS.einrichtung.name);
  await page.locator('#signerName').fill('Erika Muster');
  await page.locator('#signerEmail').fill(email);
  await page.locator('#subject').fill(`Vollmacht zur Probe ${randomUUID().slice(0, 8)}`);
  await page
    .locator('#poaPdf')
    .setInputFiles({ name: 'vollmacht.pdf', mimeType: 'application/pdf', buffer: PDF });
  await page.getByRole('button', { name: /Anlegen/ }).click();
  const senden = page.getByRole('button', { name: 'Zur Unterschrift senden' });
  await senden.click({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Erneut senden' })).toBeVisible({
    timeout: 30_000,
  });

  let link: string | null = null;
  await expect
    .poll(
      async () =>
        (link = await fetchMailLink(
          request,
          email,
          /https?:\/\/[^\s"'<>]+\/poa\/sign\?token=[\w-]+/,
        )),
      { timeout: 30_000 },
    )
    .not.toBeNull();
  const { pathname, search } = new URL(link!);

  const fremd = await browser.newContext();
  const seite = await fremd.newPage();
  await seite.goto(portalUrl(`${pathname}${search}`));
  const ansehen = seite.getByRole('link', { name: 'Zu unterzeichnendes Dokument (PDF) ansehen' });
  await expect(ansehen).toBeVisible();
  await snapshot(seite, testInfo, '1-signaturseite');
  const [dokument] = await Promise.all([fremd.waitForEvent('page'), ansehen.click()]);
  await zeigtPdf(dokument);
  await dokument.waitForTimeout(1500);
  await testInfo.attach('2-dokument', {
    body: await dokument.screenshot(),
    contentType: 'image/png',
  });
  expect(await pdfCsp(fremd, dokument.url())).toMatch(OHNE_SKRIPTE);
  await fremd.close();
  await page.context().close();
});
