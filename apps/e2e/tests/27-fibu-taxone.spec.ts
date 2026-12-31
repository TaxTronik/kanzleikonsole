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
//      Adresse, beantwortet auf der zweiten Seite, gibt eine Buchung an die Kanzlei
//      (Text im Postfach, E-Mail, lesbar in der Mandantenakte, K-T01) und öffnet
//      Adressen, die es nicht (mehr) gibt.
//   8. Eigener Test: Sie trägt mehr Fahrten ein, als eine Seite fasst (50), und
//      blättert über die Adresse (FIBU-TRAVEL-001, TX1-LST-001).
//   9. Eigener Test: Sie lädt 24 MB in einer Sendung hoch, danach eine Sendung knapp
//      über der Grenze. Next kürzte beides früher bei 10 MB (FP-A7-16).
// Voraussetzung: Dev-Seed (Mustermann GmbH mit Portal-Kontakt, Nachrichtenfach
// an), DEV_SKIP_TOTP, MailHog für den Magic-Link wie im CI-Job e2e-paranoid.
import { randomInt, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { portalUrl } from './helpers/adressen';
import { ADMIN_EMAIL } from './helpers/auth';
import { berlinToday, loginAs, snapshot, sqlText } from './helpers/fibu';
import { gotoReady } from './helpers/page-ready';
import { loginAsMandant } from './helpers/portal-auth';
import { psql } from './helpers/postgres';
import { bankCsv, chooseFiles, openInbound, unlockTaxone } from './helpers/taxone';

const PORTAL_CLIENT_DATEV_NO = '10001';

/**
 * Kleinste gültige PDF-Datei (eine Seite, ein Text), synthetisch; `padding` macht sie um so
 * viele Bytes größer (ein Objekt, auf das nichts verweist).
 */
function minimalPdf(text: string, padding = 0): Buffer {
  const content = `BT /F1 14 Tf 72 760 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...(padding > 0 ? [`<< /Length ${padding} >>\nstream\n${'x'.repeat(padding)}\nendstream`] : []),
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
  const date = berlinToday().iso;
  return bankCsv(
    Array.from({ length: count }, (_, i) => ({
      date,
      amount: `-${10 + i},${String(i % 100).padStart(2, '0')}`,
      counterparty: `Beispielfirma ${i}`,
      purpose: `${run} ${i}`,
    })),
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
    await page.goto(portalUrl('/portal/taxone/rechnungen/neu'));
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
    await openInbound(page);
    await chooseFiles(page, [
      {
        name: `beleg-${run}.pdf`,
        mimeType: 'application/pdf',
        buffer: minimalPdf(`Beispiel Lieferant GmbH ${run} 42,00 EUR`),
      },
    ]);
    await expect(
      page.getByText(`„beleg-${run}.pdf“ ist angekommen. Virenprüfung und Auswertung laufen noch`, {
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
    await gotoReady(page, portalUrl('/portal/taxone/fragen'), page.getByLabel('Ihre Frage'));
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
    await openInbound(page);
    const hint = page.getByText(/Kontoauszüge: Ihre Kanzlei muss erst das Bankkonto einrichten/);
    await expect(hint).toHaveCount(missing ? 1 : 0);
    await chooseFiles(page, [{ name: title, mimeType: 'text/csv', buffer: accountCsv(run, iban) }]);
    await expect(page.getByText(`„${title}“ ist angekommen.`, { exact: false })).toBeVisible();
    const portalEntry = page
      .getByRole('region', { name: /^Zu (einer|\d+) hochgeladenen Datei(en)?$/ })
      .getByRole('listitem')
      .filter({ hasText: title });
    await expect(async () => {
      await page.reload();
      await expect(portalEntry).toContainText(
        missing ? 'das Bankkonto' : 'zu einem anderen Konto',
        { timeout: 2_000 },
      );
    }).toPass({ timeout: 90_000 });
    // Nach dem Laden steht der Hinweis im Bild, auch wenn weiter unten eine Frage wartet.
    await expect(portalEntry).toBeInViewport();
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

  test('FP-A7-16: 24 MB in einer Sendung kommen vollständig an, knapp über der Grenze steht der Grund', async ({
    browser,
    page,
    request,
  }, testInfo) => {
    const run = randomUUID().slice(0, 8);
    const mib = 1024 * 1024;
    const lead = await loginAs(browser, ADMIN_EMAIL);
    await unlockTaxone(lead, portalClientId());
    await lead.context().close();
    const files = (sizes: readonly number[], name: string) =>
      sizes.map((size, index) => ({
        name: `${name}-${run}-${index}.pdf`,
        mimeType: 'application/pdf',
        buffer: minimalPdf(`Beispiel Lieferant GmbH ${run} ${name} ${index}`, size * mib),
      }));

    await loginAsMandant(page, request);
    await openInbound(page);
    const sent = files([12, 12], 'gross');
    await chooseFiles(page, sent);
    await expect(page.getByText(/^2 Dateien sind angekommen\./)).toBeVisible();
    // Abgelegt ist jede Datei in voller Länge, und fibu nimmt beide an.
    const stored = (condition: string) =>
      psql(
        `SELECT string_agg(v.size_bytes::text, ',' ORDER BY d.title) FROM document d
          JOIN document_version v ON v.document_id = d.id
          WHERE d.title LIKE ${sqlText(`gross-${run}-%`)} ${condition}`,
      );
    const sizes = sent.map((file) => file.buffer.length).join(',');
    expect(stored('')).toBe(sizes);
    await expect
      .poll(
        () =>
          stored(
            `AND EXISTS (SELECT 1 FROM fibu_document_reference r
              WHERE r.document_id = d.id AND r.fibu_angenommen_am IS NOT NULL)`,
          ),
        { timeout: 90_000, intervals: [2_000] },
      )
      .toBe(sizes);

    await openInbound(page);
    await chooseFiles(page, files([13, 12.5], 'zuviel'));
    await expect(
      page.getByText('Das ist zu viel auf einmal. Bitte in kleineren Teilen hochladen.'),
    ).toBeVisible();
    expect(
      psql(`SELECT count(*) FROM document WHERE title LIKE ${sqlText(`zuviel-${run}-%`)}`),
    ).toBe('0');
    await snapshot(page, testInfo, '9-zu-viel');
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
    const eingang = portalUrl('/portal/taxone/eingang');
    await openInbound(page);
    await chooseFiles(page, [
      { name: `umsaetze-${run}.csv`, mimeType: 'text/csv', buffer: statementCsv(run, 105) },
    ]);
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

    // „Ihre Betreuung fragen“ (K-T01): fibu legt die Frage an, die Konsole Text und E-Mail.
    const shown = await question.innerText();
    await question.getByRole('button', { name: /^Ihre \S+ fragen/ }).click();
    await expect.poll(left, { timeout: 30_000 }).toBe(before - 2);
    const [threadId, body] = psql(
      `SELECT thread_id || '|' || body FROM portal_inbox_message
        WHERE client_id = '${portalClientId()}' AND author_type = 'CLIENT_CONTACT'
        ORDER BY created_at DESC LIMIT 1`,
    ).split('|');
    const purpose = /^Vom Kontoauszug: Abbuchung am .+ Verwendungszweck: (.+)\. Wozu/.exec(body!);
    expect(purpose, `Text der Frage: ${body}`).not.toBeNull();
    expect(shown).toContain(purpose![1]);
    expect(
      Number(
        psql(
          `SELECT count(*) FROM mail_outbox WHERE purpose = 'taxone-rueckfrage'
            AND resource_id = '${threadId}' AND payload::text NOT LIKE '%Beispielfirma%'`,
        ),
      ),
      'E-Mail an die Betreuung eingeplant, ohne Angaben der Buchung',
    ).toBeGreaterThan(0);
    const advisor = await loginAs(browser, ADMIN_EMAIL);
    await advisor.goto(`/staff/clients/${portalClientId()}/taxone/fragen`);
    const asked = advisor.getByRole('listitem').filter({ hasText: body! });
    await expect(asked.getByRole('textbox', { name: 'Antwort' })).toBeVisible();
    await advisor.context().close();

    // Hinter der letzten Seite steht die letzte; Unlesbares fällt auf die Vorgabe.
    await page.goto(`${eingang}?konto=999&stapel=zwei&beleg=neu`);
    await expect(pager).toContainText(/Seite (\d+) von \1$/);
    await page.goto(portalUrl('/portal/taxone/rechnungen?ansicht=entwurf&jahr=1&seite=999'));
    await expect(page.getByRole('heading', { name: 'Rechnungen', level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: /^Entwürfe/ })).toHaveAttribute(
      'aria-current',
      /^(true|page)$/,
    );
  });

  test('Fahrten kommen seitenweise über die Adresse', async ({
    browser,
    page,
    request,
  }, testInfo) => {
    const run = randomUUID().slice(0, 8);
    const lead = await loginAs(browser, ADMIN_EMAIL);
    await unlockTaxone(lead, portalClientId());
    await lead.context().close();

    // Die erste Fahrt über das Formular, mit Ausgangsort und Ziel.
    await loginAsMandant(page, request);
    const save = page.getByRole('button', { name: 'Fahrt speichern' });
    await gotoReady(page, portalUrl('/portal/taxone/fahrten/neu'), save);
    const base = page.getByRole('button', { name: 'Ausgangsort anlegen' });
    if (await base.isVisible()) {
      await base.click();
      const start = page.getByRole('dialog', { name: 'Wo beginnen Ihre Fahrten meistens?' });
      await start.getByLabel('Wie nennen Sie den Ort?').fill('Büro');
      await start.getByRole('button', { name: 'Ort speichern' }).click();
      await expect(start).toHaveCount(0);
    }
    await page.getByRole('button', { name: /^Neuer Ort/ }).click();
    const place = page.getByRole('dialog', { name: 'Neuer Ort' });
    await place.getByLabel('Name des Orts').fill(`Beispielkunde ${run}`);
    await place.getByLabel(/^Wie weit ist es von/).fill('12,4');
    await place.getByRole('button', { name: 'Ort speichern' }).click();
    await expect(place).toHaveCount(0);
    await page.getByLabel('Anlass').fill(`Besuch ${run} 1.`);
    const [first] = await Promise.all([
      page.waitForRequest((r) => r.method() === 'POST' && 'next-action' in r.headers()),
      save.click(),
    ]);
    await expect(page).toHaveURL(/\/portal\/taxone\/fahrten$/);
    await expect(page.getByText(`Besuch ${run} 1.`)).toBeVisible();

    // Fünfzig weitere mit derselben Anfrage; nur der Anlass ist ein anderer.
    const headers = Object.fromEntries(
      Object.entries(first.headers()).filter(([name]) =>
        ['accept', 'content-type', 'next-action', 'next-router-state-tree'].includes(name),
      ),
    );
    const saved = await page.evaluate(
      async ({ url, body, headers, purpose }) => {
        let ok = 0;
        for (let trip = 2; trip <= 51; trip += 1) {
          const answer = await fetch(url, {
            method: 'POST',
            headers,
            body: body.replace(`${purpose} 1.`, `${purpose} ${trip}.`),
          });
          if ((await answer.text()).includes('"ok":true')) ok += 1;
        }
        return ok;
      },
      { url: first.url(), body: first.postData()!, headers, purpose: `Besuch ${run}` },
    );
    expect(saved).toBe(50);

    await page.goto(portalUrl('/portal/taxone/fahrten'));
    const trips = page.getByRole('link').filter({ hasText: /Besuch [0-9a-f]{8} \d+\./ });
    const pager = page.getByRole('navigation', { name: 'Fahrten blättern' });
    await expect(pager).toContainText(/Seite 1 von \d+/);
    await expect(trips).toHaveCount(50);
    const firstPage = await trips.allInnerTexts();
    await pager.getByRole('link', { name: 'Eine Seite weiter' }).click();
    await expect(page).toHaveURL(/\/fahrten\?seite=2(#|$)/);
    await expect(pager).toContainText(/Seite 2 von \d+/);
    expect(firstPage).not.toContain(await trips.first().innerText());
    await snapshot(page, testInfo, '8-fahrten-seite-2');
    // Hinter der letzten Seite steht die letzte.
    await page.goto(portalUrl('/portal/taxone/fahrten?seite=999'));
    await expect(pager).toContainText(/Seite (\d+) von \1$/);
    await expect(trips.first()).toBeVisible();
  });
});
