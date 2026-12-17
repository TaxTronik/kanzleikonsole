// Fachkatalog: FIBU-PORTAL-001, FIBU-AKTEUR-001; im Dienst FIBU-SOURCE-IMPORT-001.
//
// taxone („Mein Betrieb“) gegen den echten fibu-Dienst (F6, ADR 0016):
//   1. Die Kanzlei schaltet taxone für die Mandantin frei und legt eine
//      Leistung an, die sie freigibt (Mandantenakte, Bereich taxone).
//   2. Die Mandantin schreibt im Portal eine Rechnung: neuer Kunde, die
//      freigegebene Leistung, Entwurf speichern. Der Entwurf steht danach in
//      der Rechnungsliste; gespeichert ist er in fibu.
//   3. Sie lädt einen Beleg hoch. Die Konsole legt die Datei ab und beauftragt
//      den Worker, der sie an fibu übergibt (asynchron, Antwort 202). Der
//      Worker läuft im Job e2e-paranoid nicht; geprüft wird die Annahme.
// Voraussetzung: Dev-Seed (Mustermann GmbH mit Portal-Kontakt), DEV_SKIP_TOTP,
// MailHog für den Magic-Link wie im CI-Job e2e-paranoid.
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { ADMIN_EMAIL } from './helpers/auth';
import { ensureLedger, loginAs, snapshot, sqlText } from './helpers/fibu';
import { gotoReady } from './helpers/page-ready';
import { loginAsMandant } from './helpers/portal-auth';
import { psql } from './helpers/postgres';

const PORTAL_CLIENT_DATEV_NO = '10001';

/** Kleinste gültige PDF-Datei (eine Seite, ein Text), synthetisch. */
function minimalPdf(text: string): Buffer {
  const content = `BT /F1 14 Tf 72 760 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

test.describe('taxone im Portal gegen den fibu-Dienst (F6)', () => {
  test.setTimeout(300_000);

  test('Freischaltung und Leistung in der Kanzlei, Rechnungsentwurf und Beleg im Portal', async ({
    browser,
    page,
    request,
  }, testInfo) => {
    const run = randomUUID().slice(0, 8);
    const clientId = psql(
      `SELECT c.id FROM client c JOIN tenant t ON t.id = c.tenant_id WHERE t.slug = 'default' AND c.datev_no = ${sqlText(PORTAL_CLIENT_DATEV_NO)};`,
    );
    expect(clientId, 'Mandant Mustermann GmbH aus dem Dev-Seed fehlt').toMatch(/^[0-9a-f-]{36}$/);
    const akte = `/staff/clients/${clientId}/taxone`;

    // 1. Kanzlei: Buchhaltung (Voraussetzung), Freischaltung, Leistung.
    const lead = await loginAs(browser, ADMIN_EMAIL);
    await ensureLedger(lead, clientId);
    await lead.goto(akte);
    const unlock = lead.getByRole('button', { name: 'Für den Mandanten freischalten' });
    const lock = lead.getByRole('button', { name: 'Freischaltung aufheben' });
    await expect(unlock.or(lock)).toBeVisible();
    if (await unlock.isVisible()) await unlock.click();
    await expect(lock).toBeVisible();

    const leistung = `Beratung ${run}`;
    await lead.goto(`${akte}/leistungen/neu`);
    await lead.getByLabel('Bezeichnung auf dem Beleg').fill(leistung);
    await lead.getByRole('textbox', { name: 'Preis' }).fill('80,00');
    await lead.getByRole('button', { name: 'brutto', exact: true }).click();
    await lead.getByRole('button', { name: '19 %', exact: true }).click();
    await lead.getByRole('button', { name: 'Speichern', exact: true }).click();
    await lead.getByRole('button', { name: /^Freigeben/ }).click();
    await expect(lead.getByText(/freigegeben/i).first()).toBeVisible();
    await snapshot(lead, testInfo, '1-kanzlei-leistung');
    await lead.context().close();

    // 2. Portal: Rechnung mit neuem Kunden und der Leistung als Entwurf.
    await loginAsMandant(page, request);
    await page.goto('/portal/taxone/rechnungen/neu');
    const kunde = `Beispiel Kunde ${run} GmbH`;
    await page.getByRole('button', { name: /^Neuer Kunde/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Neuer Kunde' });
    await dialog.getByRole('button', { name: 'Firma', exact: true }).click();
    await dialog.getByLabel('Name').fill(kunde);
    await dialog.getByLabel('Straße und Hausnummer').fill('Musterweg 2');
    await dialog.getByLabel('PLZ').fill('10115');
    await dialog.getByLabel('Ort').fill('Berlin');
    await dialog.getByRole('button', { name: 'Speichern und auswählen' }).click();
    await expect(dialog).toHaveCount(0);
    // Für eine Firma zeigt taxone Nettopreise: 80,00 € brutto sind 67,23 € netto.
    await page
      .getByRole('button', { name: new RegExp(`^${leistung}, 67,23 € je Stunde, netto`) })
      .click();
    await expect(page.getByText('80,00 €').first()).toBeVisible();
    await snapshot(page, testInfo, '2-portal-rechnung');
    await page.getByRole('button', { name: 'Als Entwurf speichern' }).first().click();
    await page.waitForURL(/\/portal\/taxone\/rechnungen$/);
    const entwurf = page.getByRole('link').filter({ hasText: kunde });
    await expect(entwurf).toContainText('Entwurf');
    await expect(entwurf).toContainText('80,00 €');

    // 3. Portal: Beleg hochladen; die Konsole nimmt ihn an und beauftragt den Worker.
    // Erst die hydrierte Seite: Vorher ginge die Auswahl am Dateifeld verloren.
    await gotoReady(
      page,
      '/portal/taxone/eingang',
      page.getByRole('button', { name: 'Hochladen' }),
    );
    await page
      .locator('input[type="file"][multiple]:not([capture])')
      .first()
      .setInputFiles({
        name: `beleg-${run}.pdf`,
        mimeType: 'application/pdf',
        buffer: minimalPdf(`Beispiel Lieferant GmbH ${run} 42,00 EUR`),
      });
    await expect(
      page.getByText(`„beleg-${run}.pdf“ ist angekommen. Die Auswertung läuft noch`, {
        exact: false,
      }),
    ).toBeVisible();
    await snapshot(page, testInfo, '3-portal-beleg');
  });
});
