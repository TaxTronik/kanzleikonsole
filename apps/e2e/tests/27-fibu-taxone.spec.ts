// Fachkatalog: FIBU-PORTAL-001, FIBU-AKTEUR-001; im Dienst FIBU-SOURCE-IMPORT-001.
//
// taxone („Mein Betrieb“) gegen den echten fibu-Dienst (F6, ADR 0016):
//   1. Die Kanzlei schaltet taxone für die Mandantin frei und legt eine
//      Leistung an, die sie freigibt (Mandantenakte, Bereich taxone).
//   2. Die Mandantin schreibt im Portal eine Rechnung: neuer Kunde, die
//      freigegebene Leistung, Entwurf speichern. Der Entwurf steht danach in
//      der Rechnungsliste; gespeichert ist er in fibu.
//   3. Sie lädt einen Beleg hoch. Die Konsole legt die Datei ab (Herkunft
//      Portal, ID von der Konsole) und beauftragt den Worker, der sie an fibu
//      übergibt (asynchron, Antwort 202). Seit E3 (Prüfbericht K-T03) läuft im
//      Job e2e-paranoid ein Konsole-Worker: Geprüft wird, dass fibu den Beleg
//      annimmt (Bindung mit Annahmezeitpunkt) und er im Eingang erscheint.
//   5. Sie stellt eine Frage; der Text steht im Postfach der Konsole, die
//      Kanzlei antwortet in der Mandantenakte, die Antwort erscheint im Portal
//      (E3, K-T01).
//   6. Eigener Test: Sie lädt einen Kontoauszug hoch, bevor das Bankkonto steht.
//      Portal und Arbeitsliste nennen den Grund; die Kanzlei richtet das Konto ein,
//      erst mit einer anderen IBAN als im Auszug, dann mit der richtigen, und
//      übergibt den Beleg jedes Mal erneut, bis fibu ihn annimmt (FP-A7-16).
//   7. Eigener Test: Sie lädt eine Umsatzliste mit mehr Buchungen hoch, als eine
//      Seite Kontofragen fasst (Vertrag, TX1-LST-001: 100), blättert über die
//      Adresse, beantwortet auf der zweiten Seite und öffnet Adressen, die es
//      nicht (mehr) gibt.
// Voraussetzung: Dev-Seed (Mustermann GmbH mit Portal-Kontakt, Nachrichtenfach
// an), DEV_SKIP_TOTP, MailHog für den Magic-Link wie im CI-Job e2e-paranoid.
import { randomInt, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_EMAIL } from './helpers/auth';
import { berlinToday, ensureLedger, loginAs, snapshot, sqlText } from './helpers/fibu';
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

/** Mustermann GmbH aus dem Dev-Seed; ihr Kontakt meldet sich im Portal an. */
function portalClientId(): string {
  const id = psql(
    `SELECT c.id FROM client c JOIN tenant t ON t.id = c.tenant_id WHERE t.slug = 'default' AND c.datev_no = ${sqlText(PORTAL_CLIENT_DATEV_NO)};`,
  );
  expect(id, 'Mandant Mustermann GmbH aus dem Dev-Seed fehlt').toMatch(/^[0-9a-f-]{36}$/);
  return id;
}

/** Kanzlei: Buchhaltung (Voraussetzung) und Freischaltung; endet in der Akte, Bereich taxone. */
async function unlockTaxone(lead: Page, clientId: string): Promise<void> {
  await ensureLedger(lead, clientId);
  await lead.goto(`/staff/clients/${clientId}/taxone`);
  const unlock = lead.getByRole('button', { name: 'Für den Mandanten freischalten' });
  const lock = lead.getByRole('button', { name: 'Freischaltung aufheben' });
  await expect(unlock.or(lock)).toBeVisible();
  if (await unlock.isVisible()) await unlock.click();
  await expect(lock).toBeVisible();
}

/** Gültige IBAN einer erfundenen Bank (Bankleitzahl 00000000) mit richtiger Prüfziffer. */
function testIban(): string {
  const account = String(randomInt(1, 10_000_000_000)).padStart(10, '0');
  const bban = `${'0'.repeat(8)}${account}`;
  // D = 13, E = 14; Prüfziffer nach ISO 13616 (Modulo 97).
  const check = 98n - (BigInt(`${bban}131400`) % 97n);
  return `DE${String(check).padStart(2, '0')}${bban}`;
}

/** Umsatzliste mit einer Buchung, die das eigene Konto nennt. */
function accountCsv(run: string, iban: string): Buffer {
  const day = berlinToday().iso.split('-').reverse().join('.');
  return Buffer.from(
    'Auftragskonto;Buchungstag;Betrag;Auftraggeber/Empfänger;Verwendungszweck\n' +
      `${iban};${day};-12,50;Beispielfirma;Auszug ${run}\n`,
  );
}

/** Umsatzliste einer Bank: Abbuchungen des heutigen Tages, zu denen taxone nichts kennt. */
function statementCsv(run: string, count: number): Buffer {
  const day = berlinToday().iso.split('-').reverse().join('.');
  const rows = Array.from(
    { length: count },
    (_, i) =>
      `${day};-${10 + i},${String(i % 100).padStart(2, '0')};Beispielfirma ${i};${run} ${i}`,
  );
  return Buffer.from(
    `Buchungstag;Betrag;Auftraggeber/Empfänger;Verwendungszweck\n${rows.join('\n')}\n`,
  );
}

test.describe('taxone im Portal gegen den fibu-Dienst (F6)', () => {
  test.setTimeout(300_000);

  test('Freischaltung und Leistung in der Kanzlei, Rechnungsentwurf und Beleg im Portal', async ({
    browser,
    page,
    request,
  }, testInfo) => {
    const run = randomUUID().slice(0, 8);
    const clientId = portalClientId();
    const akte = `/staff/clients/${clientId}/taxone`;

    // 1. Kanzlei: Buchhaltung (Voraussetzung), Freischaltung, Leistung.
    const lead = await loginAs(browser, ADMIN_EMAIL);
    await unlockTaxone(lead, clientId);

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

    // 4. Konsole-Worker → fibu (E3, K-T03): Das Dokument trägt die Herkunft
    // (K-T02), fibu nimmt den Beleg an, und der Eingang zeigt ihn.
    const dateiname = sqlText(`beleg-${run}.pdf`);
    expect(psql(`SELECT origin::text FROM document WHERE title = ${dateiname}`)).toBe(
      'PORTAL_UPLOAD',
    );
    await expect
      .poll(
        () =>
          psql(
            `SELECT count(*) FROM fibu_document_reference r JOIN document d ON d.id = r.document_id
              WHERE d.title = ${dateiname} AND r.fibu_subject = 'BELEG'
                AND r.fibu_angenommen_am IS NOT NULL AND r.released_at IS NULL`,
          ),
        { timeout: 90_000, intervals: [2_000] },
      )
      .toBe('1');
    // Im Eingang steht der Beleg mit Absender oder Dateiname (taxone-ui, inbound-view).
    await expect(async () => {
      await page.reload();
      await expect(
        page.getByText(new RegExp(`beleg-${run}\\.pdf|Beispiel Lieferant GmbH ${run}`)).first(),
      ).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 60_000 });
    await snapshot(page, testInfo, '4-portal-eingang');

    // 5. Rückfrage (E3, K-T01): Der Text steht im Postfach der Konsole, fibu
    // hält nur die Thread-ID; die Betreuung bekommt eine E-Mail ohne Text, die
    // Antwort der Kanzlei steht als Nachricht im selben Thread.
    const frage = `Gehört der Beleg ${run} zum Betrieb?`;
    await gotoReady(page, '/portal/taxone/fragen', page.getByLabel('Ihre Frage'));
    await page.getByLabel('Ihre Frage').fill(frage);
    await page.getByRole('button', { name: /abgeben$/ }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Abgegeben' })).toBeVisible();
    const threadId = psql(
      `SELECT id FROM portal_inbox_thread WHERE subject = ${sqlText(`Frage: ${frage}`)}`,
    );
    expect(threadId).toMatch(/^[0-9a-f-]{36}$/);
    expect(
      psql(
        `SELECT count(*) FROM portal_inbox_message WHERE thread_id = '${threadId}'
          AND author_type = 'CLIENT_CONTACT' AND body = ${sqlText(frage)}`,
      ),
    ).toBe('1');
    expect(
      Number(
        psql(
          `SELECT count(*) FROM mail_outbox WHERE purpose = 'taxone-rueckfrage'
            AND resource_id = '${threadId}' AND payload::text NOT LIKE ${sqlText(`%${run}%`)}`,
        ),
      ),
      'E-Mail an die Betreuung eingeplant, ohne Fragetext',
    ).toBeGreaterThan(0);
    await page.reload();
    await expect(page.getByText(frage)).toBeVisible();

    const betreuung = await loginAs(browser, ADMIN_EMAIL);
    await betreuung.goto(`${akte}/fragen`);
    await expect(betreuung.getByText(frage)).toBeVisible();
    const antwort = `Ja, Beleg ${run} gehört dazu.`;
    await betreuung.getByRole('textbox', { name: 'Antwort' }).first().fill(antwort);
    await betreuung.getByRole('button', { name: 'Antworten', exact: true }).first().click();
    // Erst die gespeicherte Nachricht zählt: Der Text im Eingabefeld ist schon
    // vorher sichtbar, die Aktion (fibu, dann Thread) läuft noch.
    await expect
      .poll(
        () =>
          psql(
            `SELECT count(*) FROM portal_inbox_message WHERE thread_id = '${threadId}'
              AND author_type = 'STAFF' AND body = ${sqlText(antwort)}`,
          ),
        { timeout: 30_000, intervals: [500, 1_000, 2_000] },
      )
      .toBe('1');
    await betreuung.reload();
    await expect(betreuung.getByRole('textbox', { name: 'Antwort' })).toHaveCount(0);
    await expect(betreuung.getByText(antwort)).toBeVisible();
    await snapshot(betreuung, testInfo, '5-kanzlei-antwort');
    await betreuung.context().close();
    await page.reload();
    await expect(page.getByText(antwort)).toBeVisible();
    await snapshot(page, testInfo, '5-portal-antwort');
  });

  test('FP-A7-16: Kontoauszug ohne passendes Bankkonto, Kanzlei richtet es ein, fibu nimmt an', async ({
    browser,
    page,
    request,
  }, testInfo) => {
    const run = randomUUID().slice(0, 8);
    const clientId = portalClientId();
    const iban = testIban();
    const title = `auszug-${run}.csv`;
    const accepted = () =>
      psql(
        `SELECT count(*) FROM fibu_document_reference r JOIN document d ON d.id = r.document_id
          WHERE d.title = ${sqlText(title)} AND r.fibu_angenommen_am IS NOT NULL`,
      );

    const lead = await loginAs(browser, ADMIN_EMAIL);
    await unlockTaxone(lead, clientId);
    const accounts = lead.locator('#bankkonten');
    /** Bankkonto mit dieser IBAN: Das erste legt sie an, danach berichtigt sie es. */
    const saveIban = async (value: string) => {
      const edit = accounts.getByRole('button', { name: / bearbeiten$/ }).first();
      if (await accounts.getByText('Noch kein Bankkonto.').isVisible()) {
        const form = accounts.getByRole('form', { name: 'Bankkonto anlegen' });
        await form.getByLabel('Bezeichnung').fill('Geschäftskonto');
        await form.getByLabel('IBAN').fill(value);
        await form.getByRole('button', { name: 'Bankkonto anlegen' }).click();
      } else {
        await edit.click();
        const form = accounts.getByRole('form', { name: / bearbeiten$/ });
        await form.getByLabel('IBAN').fill(value);
        await form.getByRole('button', { name: 'Bankkonto speichern' }).click();
      }
      await expect(accounts.getByRole('status')).toContainText('Arbeitsliste');
      await expect(accounts.getByText(value.replace(/\s/g, ''))).toBeVisible();
    };
    const entry = lead
      .getByRole('region', { name: /^Nicht übergebene Belege/ })
      .getByRole('row')
      .filter({ hasText: title });
    /** Der Eintrag der Arbeitsliste nennt den Grund und führt zu den Bankkonten. */
    const expectReason = async (reason: RegExp) => {
      await expect(async () => {
        await lead.goto('/staff/fibu');
        await expect(entry).toContainText(reason, { timeout: 2_000 });
      }).toPass({ timeout: 90_000 });
    };
    const openAccounts = async () => {
      await entry.getByRole('link', { name: /^Bankkonten von .* öffnen$/ }).click();
      await expect(accounts).toBeVisible();
    };
    const transferAgain = async () => {
      await lead.goto('/staff/fibu');
      // Der Worker beginnt sofort; die Seite zeigt danach den Vermerk oder schon das Ergebnis.
      const [antwort] = await Promise.all([
        lead.waitForResponse((r) => r.request().method() === 'POST'),
        entry.getByRole('button', { name: `Erneut übergeben: ${title}` }).click(),
      ]);
      expect(antwort.ok()).toBe(true);
    };

    // Beim ersten Lauf fehlt das Konto; ein Wiederholungslauf beginnt mit einer anderen IBAN.
    const missing = await accounts.getByText('Noch kein Bankkonto.').isVisible();
    if (!missing) await saveIban(testIban());

    // Die Mandantin erfährt vor dem Hochladen, was fehlt; angenommen wird die Datei trotzdem.
    await loginAsMandant(page, request);
    await gotoReady(
      page,
      '/portal/taxone/eingang',
      page.getByRole('button', { name: 'Hochladen' }),
    );
    const hint = page.getByText(/Kontoauszüge: Ihre Kanzlei muss erst das Bankkonto einrichten/);
    await expect(hint).toHaveCount(missing ? 1 : 0);
    await page
      .locator('input[type="file"][multiple]:not([capture])')
      .first()
      .setInputFiles({ name: title, mimeType: 'text/csv', buffer: accountCsv(run, iban) });
    await expect(page.getByText(`„${title}“ ist angekommen.`, { exact: false })).toBeVisible();
    const portalEntry = page
      .getByRole('region', { name: /^Zu (einer Datei|\d+ Dateien) von Ihnen$/ })
      .getByRole('listitem')
      .filter({ hasText: title });
    await expect(async () => {
      await page.reload();
      await expect(portalEntry).toContainText(
        missing ? 'das Bankkonto' : 'zu einem anderen Konto',
        { timeout: 2_000 },
      );
    }).toPass({ timeout: 90_000 });
    await snapshot(page, testInfo, '6-portal-bankkonto');

    if (missing) {
      await expectReason(/fehlt ein Bankkonto/);
      await snapshot(lead, testInfo, '6-kanzlei-bankkonto-fehlt');
      await openAccounts();
      await saveIban(testIban());
      await transferAgain();
    }
    await expectReason(/nennt eine andere IBAN/);
    await snapshot(lead, testInfo, '6-kanzlei-iban-abweichend');
    expect(accepted()).toBe('0');
    await openAccounts();
    await saveIban(iban);
    await transferAgain();
    await expect.poll(accepted, { timeout: 90_000, intervals: [2_000] }).toBe('1');
    await lead.goto('/staff/fibu');
    await expect(lead.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(entry).toHaveCount(0);
    await lead.context().close();

    await page.reload();
    await expect(page.getByRole('button', { name: 'Hochladen' })).toBeVisible();
    await expect(portalEntry).toHaveCount(0);
    await expect(hint).toHaveCount(0);
  });

  test('Kontofragen und Listen kommen seitenweise über die Adresse', async ({
    browser,
    page,
    request,
  }, testInfo) => {
    const run = randomUUID().slice(0, 8);
    // Ohne Bankkonto nimmt fibu keinen Kontoauszug an.
    const lead = await loginAs(browser, ADMIN_EMAIL);
    await unlockTaxone(lead, portalClientId());
    const moneyAccount = lead.getByRole('combobox', { name: /^Geldkonto für/ }).first();
    if (await lead.getByText('Noch kein Bankkonto.').isVisible()) {
      await lead.getByLabel('Bezeichnung').fill('Geschäftskonto');
      await lead.getByRole('button', { name: 'Bankkonto anlegen' }).click();
    }
    await expect(moneyAccount).toBeVisible();
    await lead.context().close();

    await loginAsMandant(page, request);
    const eingang = '/portal/taxone/eingang';
    await gotoReady(page, eingang, page.getByRole('button', { name: 'Hochladen' }));
    await page
      .locator('input[type="file"][multiple]:not([capture])')
      .first()
      .setInputFiles({
        name: `umsaetze-${run}.csv`,
        mimeType: 'text/csv',
        buffer: statementCsv(run, 105),
      });
    await expect(page.getByText(`„umsaetze-${run}.csv“ ist angekommen.`)).toBeVisible();

    // Mehr Fragen, als eine Seite fasst: Blättern über Links, der Stand steht in der Adresse.
    const pager = page.getByRole('navigation', { name: 'Fragen zum Kontoauszug blättern' });
    await expect(async () => {
      await page.reload();
      await expect(pager).toContainText(/Seite 1 von \d+/, { timeout: 2_000 });
    }).toPass({ timeout: 90_000 });
    await pager.getByRole('link', { name: 'Eine Seite weiter' }).click();
    await expect(page).toHaveURL(/\/eingang\?konto=2(#|$)/);
    await expect(pager).toContainText(/Seite 2 von \d+/);
    await snapshot(page, testInfo, '6-kontofragen-seite-2');

    // Eine Antwort auf der zweiten Seite zählt im ganzen Bestand.
    const question = page
      .locator('section')
      .filter({ hasText: /Vom Konto/ })
      .last();
    const left = async () =>
      Number((await question.innerText()).match(/noch ([\d.]+) Fragen/i)?.[1]?.replace('.', ''));
    const before = await left();
    expect(before).toBeGreaterThan(100);
    await question.getByRole('button', { name: /^Gehört nicht zum Betrieb/ }).click();
    await expect.poll(left).toBe(before - 1);

    // Hinter der letzten Seite steht die letzte; Unlesbares fällt auf die Vorgabe.
    await page.goto(`${eingang}?konto=999&stapel=zwei&beleg=neu`);
    await expect(pager).toContainText(/Seite (\d+) von \1$/);
    await page.goto('/portal/taxone/rechnungen?ansicht=entwurf&jahr=1&seite=999');
    await expect(page.getByRole('heading', { name: 'Rechnungen', level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: /^Entwürfe/ })).toHaveAttribute(
      'aria-current',
      /^(true|page)$/,
    );
  });
});
