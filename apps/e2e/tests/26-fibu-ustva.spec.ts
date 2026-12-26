// Fachkatalog: FIBU-CHART-001, FIBU-USTVA-001, FIBU-ELSTER-USTVA-001,
// FIBU-POST-STEPUP-001, TAX-DEADLINE-WORKDAY-001.
//
// Umsatzsteuer-Voranmeldung und ELSTER gegen den echten fibu-Dienst (F6,
// ADR 0016). Quelle: Spec 25-fibu-ustva des Modulstands 76ca3380 (M7), umgestellt:
//   1. Die Leitung richtet den Fixture-Mandanten mit TT-SKR04 und monatlicher
//      Voranmeldung ein; Übersicht und Konten nennen TT-SKR04.
//   2. Eine Erlösbuchung mit Steuerschlüssel 3 im letzten abgelaufenen Monat,
//      festgeschrieben (Selbstfreigabe der Leitung, erneute Anmeldung).
//   3. Steuern: zwölf Monate mit Fälligkeit; den Entwurf rechnet der Worker
//      des fibu-Dienstes (im Modulstand kam er per SQL dazu).
//   4. Detail: Kennzahlen aus der Buchung, als geprüft vermerken.
//   5. Lokale Prüfung: Vor der ersten Nutzung der Datenschutzhinweis zur
//      Kenntnisnahme; danach mit erneuter Anmeldung (FIBU_ELSTER_SUBMIT) gegen
//      die synthetische Bridge-Attrappe (apps/e2e/fixtures/elster-bridge-stub.mjs).
//      fibu friert den Stand ein, die Konsole prüft über packages/elster und
//      meldet das Ergebnis zurück. „An das Finanzamt übermitteln“ bleibt gesperrt.
//   6. Berichtigung des geprüften Entwurfs beauftragen.
//   7. Eigener Test: Eine Mandantin lädt nach dem Festschreiben elf Rechnungen über
//      denselben Betrag und einen Kontoauszug hoch. Die Kontofrage zeigt zehn Belege
//      und nennt den elften; in der Kanzlei führt der festgeschriebene Stapel zum
//      Nachtragsstapel, der Kontoabgleich schlägt Rechnung und Belegnummer vor, ein
//      Umsatz ohne Rechnung verlangt sie. Das Festschreiben nennt die geprüfte, nun
//      überholte Voranmeldung mit Link zur Neuberechnung (FIBU-SOURCE-IMPORT-001).
//   8. Eigener Test: Ein Prüfer lädt den Beleg dieser Buchung und sieht den Export
//      des Zeitraums (FIBU-AUDITOR-ACCESS-001).
//   9. Offener Stapel und nachträgliche Buchung im selben Monat: Liste und Detail nennen
//      die Überholung, die Fassung lässt sich nicht mehr prüfen; nach der Neuberechnung
//      gilt sie wieder (FP-S1-N05). Nach dem Wechsel auf Vierteljahre bleiben die
//      Monatsentwürfe auffindbar (FP-A1-05).
// Voraussetzung: Dev-Seed, DEV_SKIP_TOTP und im Serverprozess
// ELSTER_BRIDGE_URL/ELSTER_BRIDGE_TOKEN auf die Attrappe sowie
// ELSTER_PRIVACY_NOTICE_FILE auf die Testfassung des Hinweises, wie im CI-Job
// e2e-paranoid. Es wird nichts an ELSTER übermittelt. Die Einrichtung prüft
// nur ein frischer Seed (Wiederholungsläufe: Dev-Seed neu einspielen).
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_EMAIL } from './helpers/auth';
import {
  FIXTURE_CLIENTS,
  SETUP_MESSAGE,
  confirmStepUp,
  erfasse,
  fixtureClientId,
  loginAs,
  prueferzugangErteilen,
  snapshot,
  sqlText,
  stapelAnlegen,
  stapelFestschreiben,
} from './helpers/fibu';
import { gotoReady } from './helpers/page-ready';
import { ensurePortalContact, loginAsContact } from './helpers/portal-auth';
import { psql } from './helpers/postgres';
import { bankCsv, chooseFiles, eInvoice, openInbound, unlockTaxone } from './helpers/taxone';

const MONTHS = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
];

/** Letzter abgelaufener Monat am Berliner Kalendertag (wie lastEndedVatAdvancePeriod). */
function lastEndedMonth(now = new Date()): { year: number; month: number; period: string } {
  const [year, month] = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
  })
    .format(now)
    .split('-')
    .map(Number) as [number, number];
  const previous = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
  return { ...previous, period: `${previous.year}-${String(previous.month).padStart(2, '0')}` };
}

/**
 * Konsole-Daten für den ELSTER-Weg: Steuerverbindung mit Steuernummer im
 * ELSTER-Format (synthetisch, Testfinanzamt) und die Rechnungsstellerdaten der
 * Kanzlei als Datenlieferant. Fehlende Angaben werden ergänzt, vorhandene
 * bleiben (andere Specs nutzen dieselben Einstellungen).
 */
function ensureElsterPrerequisites(clientId: string): void {
  const client = sqlText(clientId);
  psql(`
    INSERT INTO client_tax_registration (tenant_id, client_id, label, state_code, number_elster,
      tax_office_code, tax_office_name, is_primary, updated_at)
    SELECT c.tenant_id, c.id, 'Umsatzsteuer', 'BY', '9198012345670', '9198', 'Testfinanzamt', true, now()
      FROM client c
     WHERE c.id = ${client}::uuid
       AND NOT EXISTS (SELECT 1 FROM client_tax_registration r WHERE r.client_id = c.id AND r.archived_at IS NULL);
    INSERT INTO tenant_setting (tenant_id, key, value, updated_at)
    SELECT c.tenant_id, 'invoicing.seller',
      '{"name":"Musterkanzlei GmbH","street":"Musterstraße 1","postalCode":"10115","city":"Berlin"}'::jsonb, now()
      FROM client c WHERE c.id = ${client}::uuid
    ON CONFLICT (tenant_id, key) DO UPDATE
      SET value = EXCLUDED.value || jsonb_strip_nulls(tenant_setting.value), updated_at = now();
  `);
}

/** Erlös 1000 € netto mit Steuerschlüssel 3 (19 %) im geöffneten Stapel. */
async function erfasseErloes(page: Page, beleg: string, period: string): Promise<void> {
  await erfasse(page, beleg, `${period}-01`, 'Beratungsleistung Beispiel GmbH', [
    { konto: '1800', soll: '1190,00' },
    { konto: '4400', haben: '1000,00', schluessel: '3' },
    { konto: '3806', haben: '190,00' },
  ]);
}

test.describe
  .serial('Finanzbuchführung: Voranmeldung und ELSTER gegen den fibu-Dienst (F6)', () => {
  test.setTimeout(300_000);
  const ended = lastEndedMonth();

  test('Einrichtung mit TT-SKR04 und monatlicher Voranmeldung', async ({ browser }, testInfo) => {
    const clientId = fixtureClientId('voranmeldung');
    const base = `/staff/clients/${clientId}/fibu`;
    const lead = await loginAs(browser, ADMIN_EMAIL);
    await lead.goto(base);
    const setup = lead.getByRole('button', { name: 'Buchhaltung einrichten' });
    await expect(
      setup,
      'Fixture-Mandant ist schon eingerichtet: Dev-Seed neu einspielen',
    ).toBeVisible();
    // Vorbelegung vor der ersten Eingabe: TT-SKR03, nur Jahreserklärung.
    await expect(lead.getByLabel('Kontenrahmen der Buchhaltung')).toHaveValue('TT-SKR03');
    await expect(lead.getByLabel('Voranmeldungszeitraum')).toHaveValue('ANNUAL');
    await lead.getByLabel('Kontenrahmen der Buchhaltung').selectOption('TT-SKR04');
    await lead.getByLabel('Voranmeldungszeitraum').selectOption('MONTHLY');
    await lead
      .getByLabel('Erstes Wirtschaftsjahr (Kalenderjahr des Beginns)')
      .fill(String(ended.year));
    await setup.click();
    await expect(lead.getByText('Stapel im Entwurf')).toBeVisible();
    await expect(lead.getByText(/aktive Konten \(TT-SKR04\)/)).toBeVisible();
    await expect(lead.getByRole('status').filter({ hasText: SETUP_MESSAGE })).toBeVisible();
    await lead.goto(`${base}/konten?q=4400`);
    await expect(lead.getByText(/Kontenrahmen TT-SKR04: eigene Bezeichnungen/)).toBeVisible();
    await expect(lead.getByRole('cell', { name: '4400', exact: true })).toBeVisible();
    await snapshot(lead, testInfo, '1-einrichtung-skr04-konten');
    await lead.context().close();
  });

  test('Voranmeldung: Entwurf, Prüfung, Kenntnisnahme, lokale Prüfung und Berichtigung', async ({
    browser,
  }, testInfo) => {
    const clientId = fixtureClientId('voranmeldung');
    const base = `/staff/clients/${clientId}/fibu`;
    ensureElsterPrerequisites(clientId);
    const lead = await loginAs(browser, ADMIN_EMAIL);
    const leadId = psql(
      `SELECT s.id FROM staff_user s JOIN tenant t ON t.id = s.tenant_id WHERE t.slug = 'default' AND s.email = ${sqlText(ADMIN_EMAIL)};`,
    );
    const label = `${MONTHS[ended.month - 1]} ${ended.year}`;

    // 2. Erlösbuchung im letzten abgelaufenen Monat.
    await stapelAnlegen(lead, base, ended.period);
    await erfasseErloes(lead, `AR-${ended.period}-001`, ended.period);
    await stapelFestschreiben(lead);
    await expect(
      lead.getByText(/Der Stapel ist festgeschrieben: 1 Journalnummer\(n\), [1-9]\d* Steuerfakt/),
    ).toBeVisible();

    // 3. Liste der Monate, Entwurf beauftragen; fibu rechnet ihn im eigenen Worker.
    await lead.goto(`${base}/steuern?year=${ended.year}`);
    const section = lead.getByRole('region', { name: `Umsatzsteuer-Voranmeldungen ${ended.year}` });
    await expect(section).toBeVisible();
    await expect(
      section.getByText(/Voranmeldungszeitraum monatlich, ohne Dauerfristverlängerung/),
    ).toBeVisible();
    await expect(section.locator('tbody tr')).toHaveCount(12);
    const row = section.getByTestId(`vat-row-VAT_ADVANCE-${ended.period}`);
    await expect(row).toContainText('noch kein Entwurf');
    // Vorbelegung: der letzte abgelaufene Monat am Berliner Tag.
    await expect(section.getByLabel('Zeitraum')).toHaveValue(`VAT_ADVANCE:${ended.period}`);
    await section.getByRole('button', { name: 'Entwurf berechnen' }).click();
    await expect(
      section.getByRole('status').filter({ hasText: `Entwurf ${label} beauftragt` }),
    ).toBeVisible();
    await expect(async () => {
      await lead.reload();
      await expect(row).toContainText('Arbeitsstand', { timeout: 2_000 });
    }).toPass({ timeout: 60_000 });
    await expect(row).toContainText('190,00');
    await snapshot(lead, testInfo, '2-steuern-liste');

    // 4. Detail: Kennzahlen ansehen, als geprüft vermerken.
    await row.getByRole('link', { name: label }).click();
    await expect(
      lead.getByRole('heading', { name: `Umsatzsteuer-Voranmeldung ${label}` }),
    ).toBeVisible();
    const fields = lead.getByTestId('vat-fields');
    await expect(fields.getByRole('row', { name: /81/ }).first()).toContainText('1000');
    await expect(fields.getByRole('row', { name: /83/ }).first()).toContainText('190');
    await lead.getByRole('button', { name: 'Als geprüft vermerken' }).click();
    await expect(
      lead.getByRole('status').filter({ hasText: 'als geprüft vermerkt' }),
    ).toBeVisible();
    await expect(lead.getByRole('button', { name: 'Als geprüft vermerken' })).toBeDisabled();

    // 5. Übermittlung bleibt gesperrt; lokale Prüfung erst nach Kenntnisnahme.
    await expect(lead.getByRole('button', { name: 'An das Finanzamt übermitteln' })).toBeDisabled();
    const acknowledged = psql(
      `SELECT count(*) FROM elster_privacy_acknowledgement WHERE staff_user_id = ${sqlText(leadId)}::uuid;`,
    );
    const validate = lead.getByRole('button', { name: 'Lokal gegen ELSTER prüfen' });
    await validate.click();
    if (acknowledged === '0') {
      const dialog = lead.getByRole('dialog', { name: 'Datenschutzhinweis der Finanzverwaltung' });
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByRole('region', { name: 'Wortlaut des Datenschutzhinweises' }),
      ).toContainText('TESTFASSUNG FÜR DEN E2E-LAUF');
      const confirm = dialog.getByRole('button', { name: 'Kenntnisnahme bestätigen' });
      await expect(confirm).toBeDisabled();
      await snapshot(lead, testInfo, '3-datenschutzhinweis');
      await dialog
        .getByLabel(
          'Ich habe den Datenschutzhinweis der Finanzverwaltung gelesen und zur Kenntnis genommen.',
        )
        .check();
      await confirm.click();
      await expect(dialog).toHaveCount(0);
      await expect(
        lead
          .getByRole('status')
          .filter({ hasText: 'Kenntnisnahme des Datenschutzhinweises gespeichert.' }),
      ).toBeVisible();
      await validate.click();
    }
    await confirmStepUp(lead);
    await expect(
      lead.getByRole('status').filter({
        hasText: /Lokale Prüfung abgeschlossen: Lokal geprüft, ohne Fehler \(Rückgabecode 0\)/,
      }),
    ).toBeVisible();
    const history = lead.getByTestId('vat-elster-history');
    await expect(history).toContainText('Lokal geprüft, ohne Fehler');
    await snapshot(lead, testInfo, '4-voranmeldung-geprueft-validiert');

    // 6. Berichtigung des geprüften Entwurfs beauftragen.
    const correction = lead.getByRole('button', { name: 'Berichtigung beauftragen' });
    await expect(correction).toBeDisabled();
    await lead.getByLabel(`Ich bestätige die Korrektur des Zeitraums ${label}.`).check();
    await correction.click();
    await expect(
      lead.getByRole('status').filter({ hasText: `${label}: neue Revision beauftragt` }),
    ).toBeVisible();
    // fibu rechnet die Berichtigung im eigenen Worker als neue Revision; deren
    // Zeile hat noch keine ELSTER-Prüfung, die erste bleibt in ihrer Historie.
    await expect(async () => {
      await lead.goto(`${base}/steuern?year=${ended.year}`);
      await expect(row).toContainText('Revision 2 von 2', { timeout: 2_000 });
    }).toPass({ timeout: 60_000 });
    await lead.context().close();
  });

  test('FP-S1-N05: Bankumsätze nach dem Festschreiben brauchen Belegnummer und Nachtragsstapel und überholen die Prüfung', async ({
    browser,
    page,
  }, testInfo) => {
    const run = randomUUID().slice(0, 6).toUpperCase();
    const clientId = fixtureClientId('voranmeldung');
    const base = `/staff/clients/${clientId}/fibu`;
    const label = `${MONTHS[ended.month - 1]} ${ended.year}`;
    const day = `${ended.period}-15`;

    // Kanzlei: Die Fassung ist geprüft; taxone und ein buchbares Bankkonto stehen.
    const lead = await loginAs(browser, ADMIN_EMAIL);
    await lead.goto(`${base}/steuern?year=${ended.year}`);
    const row = lead.getByTestId(`vat-row-VAT_ADVANCE-${ended.period}`);
    await expect(row).toContainText('Revision 2 von 2');
    await row.getByRole('link', { name: label }).click();
    await lead.getByRole('button', { name: 'Als geprüft vermerken' }).click();
    await expect(
      lead.getByRole('status').filter({ hasText: 'als geprüft vermerkt' }),
    ).toBeVisible();
    await unlockTaxone(lead, clientId);
    const accounts = lead.locator('#bankkonten');
    await accounts.getByLabel('Bezeichnung').fill('Geschäftskonto');
    await accounts.getByRole('button', { name: 'Bankkonto anlegen' }).click();
    const moneyAccount = accounts.getByRole('combobox', { name: 'Geldkonto für Geschäftskonto' });
    await moneyAccount.selectOption({ label: 'Bank' });
    await expect(moneyAccount).toBeEnabled();
    await expect(moneyAccount.locator('option:checked')).toHaveText('Bank');

    // Portal: elf Rechnungen über denselben Betrag, dann zwei Abbuchungen ohne Rechnungsnummer.
    const contact = ensurePortalContact(clientId, 'anna.muster@example.test');
    await loginAsContact(page, contact, FIXTURE_CLIENTS.voranmeldung.name);
    await openInbound(page);
    const numbers = Array.from(
      { length: 11 },
      (_, i) => `RE-${run}-${String(i + 1).padStart(2, '0')}`,
    );
    await chooseFiles(
      page,
      numbers.map((number, i) =>
        eInvoice({
          number,
          supplier: `Beispiel Lieferant ${i + 1} GmbH`,
          date: `${ended.period}-02`,
          net: 200,
        }),
      ),
    );
    const accepted = () =>
      psql(
        `SELECT count(*) FROM fibu_document_reference r JOIN document d ON d.id = r.document_id
          WHERE d.title LIKE ${sqlText(`RE-${run}-%`)} AND r.fibu_angenommen_am IS NOT NULL`,
      );
    await expect.poll(accepted, { timeout: 90_000, intervals: [2_000] }).toBe('11');
    // Vor dem Ende der ersten Sendung käme der Auszug in die Warteschlange der Seite.
    await expect(page.getByText(/^11 Dateien sind angekommen\./)).toBeVisible();
    await chooseFiles(page, [
      {
        name: `umsaetze-${run}.csv`,
        mimeType: 'text/csv',
        buffer: bankCsv([
          {
            date: day,
            amount: '-238,00',
            counterparty: 'Kartenzahlung',
            purpose: `Einkauf ${run}`,
          },
          {
            date: day,
            amount: '-9,90',
            counterparty: 'Beispielbank',
            purpose: `Kontoführung ${run}`,
          },
        ]),
      },
    ]);
    // Erst jetzt ist der Auszug abgelegt; ein Neuladen davor kann die Sendung abbrechen.
    await expect(page.getByText(`„umsaetze-${run}.csv“ ist angekommen.`)).toBeVisible();

    // Zehn Belege stehen zur Wahl, den elften nennt der Hinweis; „Keine davon“ führt zu ihm.
    const question = page.getByRole('region', { name: 'Frage zum Kontoauszug' });
    await expect(async () => {
      await page.reload();
      await expect(question).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 90_000 });
    if (!(await question.innerText()).includes(`Einkauf ${run}`)) {
      await question.getByRole('button', { name: 'Später' }).click();
    }
    await expect(question).toContainText(`Einkauf ${run}`);
    const invoices = question.getByRole('button', { name: /Beispiel Lieferant \d+ GmbH/ });
    await expect(invoices).toHaveCount(10);
    await expect(question).toContainText('Es kommt noch ein weiterer Beleg infrage.');
    await snapshot(page, testInfo, '5-kontofrage-elf-belege');
    const offered = await invoices.allInnerTexts();
    const eleventh = numbers.find((number) => !offered.some((text) => text.includes(number)))!;
    await question.getByRole('button', { name: 'Keine davon' }).click();
    await question.getByRole('button', { name: /^Ja: / }).filter({ hasText: eleventh }).click();
    await expect(question.getByText(`Einkauf ${run}`)).toHaveCount(0);

    // Kanzlei: Der festgeschriebene Stapel nennt beide Umsätze und legt den Nachtrag an.
    await lead.goto(`${base}/buchungen`);
    await lead.getByRole('link', { name: `Buchungen ${label}` }).click();
    const free = lead.getByRole('region', { name: 'Transaktionen ohne Stapel' });
    await expect(free).toContainText('2 Transaktionen dieses Zeitraums stehen in keinem Stapel');
    const posted = lead.url();
    await free.getByRole('button', { name: 'Nachtragsstapel anlegen' }).click();
    await lead.waitForURL(
      (url) => /\/buchungen\/[0-9a-f-]{36}$/.test(url.pathname) && url.href !== posted,
    );
    await expect(
      lead.getByRole('heading', { name: `Nachtrag: Buchungen ${label}`, level: 1 }),
    ).toBeVisible();

    // Der Kontoabgleich schlägt Rechnung und Belegnummer vor.
    const items = lead.getByRole('list', { name: 'Transaktionen des Stapels' });
    const editor = lead.getByRole('form', { name: 'Buchung der Transaktion' });
    const reference = editor.getByLabel('Belegnummer (Belegfeld 1)');
    await items.getByRole('button', { name: new RegExp(`Einkauf ${run}`) }).click();
    await expect(editor.getByRole('list', { name: 'Zugeordnete Belege' })).toContainText(
      `aus dem Kontoabgleich (Rechnung ${eleventh})`,
    );
    await expect(reference).toHaveValue(eleventh);
    await editor.getByLabel('Buchungszweck').selectOption({ label: 'Wareneinkauf' });
    await editor.getByLabel(/^Leistungsdatum/).fill(`${ended.period}-02`);
    await editor.getByLabel('Lieferant (Name)').fill('Beispiel Lieferant GmbH');
    await editor.getByLabel('Rechnungsdatum').fill(`${ended.period}-02`);
    await editor.getByLabel('Rechnung eingegangen am').fill(`${ended.period}-03`);
    await snapshot(lead, testInfo, '5-vorschlag-kontoabgleich');
    await editor.getByRole('button', { name: 'Buchung speichern' }).click();
    await expect(editor.getByText('Transaktion gebucht.')).toBeVisible();

    // Ohne Rechnung bleibt die Belegnummer leer und Pflicht; das Feld sagt, was fehlt.
    await items.getByRole('button', { name: new RegExp(`Kontoführung ${run}`) }).click();
    await expect(reference).toHaveValue('');
    await expect(reference).toHaveAccessibleDescription(
      'Der Bankumsatz nennt keine Belegnummer. Bitte die Nummer der Rechnung oder des Belegs eintragen.',
    );
    await editor.getByLabel('Buchungszweck').selectOption({ label: 'Zahlungsgebühren' });
    await editor.getByRole('button', { name: 'Buchung speichern' }).click();
    await expect(reference).toBeFocused();
    await expect(items).toContainText('offen');
    await reference.fill(`KTO-${run}`);
    await editor.getByRole('button', { name: 'Buchung speichern' }).click();
    await expect(editor.getByText('Transaktion gebucht.')).toBeVisible();
    await expect(items).not.toContainText('offen');

    // Das Festschreiben nennt die überholte Voranmeldung und führt zu ihrer Neuberechnung.
    await stapelFestschreiben(lead);
    const outdated = lead.getByRole('status').filter({ hasText: 'Der Stapel ist festgeschrieben' });
    await expect(outdated).toContainText(
      'Eine Voranmeldung ist damit überholt und neu zu berechnen:',
    );
    await snapshot(lead, testInfo, '5-ueberholte-voranmeldung');
    await outdated.getByRole('link', { name: `${label} (geprüft) neu berechnen` }).click();
    await expect(
      lead.getByRole('heading', { name: `Umsatzsteuer-Voranmeldung ${label}` }),
    ).toBeVisible();
    await expect(lead.getByText('Diese Fassung ist überholt.')).toBeVisible();
    await lead.getByLabel(`Ich bestätige die Korrektur des Zeitraums ${label}.`).check();
    await lead.getByRole('button', { name: 'Berichtigung beauftragen' }).click();
    // Erst die Meldung belegt den Auftrag; ein Seitenwechsel davor kann die Sendung abbrechen.
    await expect(
      lead.getByRole('status').filter({ hasText: `${label}: neue Revision beauftragt` }),
    ).toBeVisible();
    await expect(async () => {
      await lead.goto(`${base}/steuern?year=${ended.year}`);
      await expect(row).toContainText('Revision 3 von 3', { timeout: 2_000 });
    }).toPass({ timeout: 90_000 });
    await expect(row).not.toContainText('überholt');
    await lead.context().close();
  });

  test('FP-A9-14: Der Prüfer lädt den gebuchten Beleg und sieht den Export seines Zeitraums', async ({
    browser,
  }, testInfo) => {
    const base = `/staff/clients/${fixtureClientId('voranmeldung')}/fibu`;
    const from = `${ended.period}-01`;
    const to = `${ended.period}-28`;
    const lead = await loginAs(browser, ADMIN_EMAIL);
    await lead.goto(`${base}/jahresabschluss`);
    const exports = lead.getByRole('region', { name: 'Exporte' });
    await exports.getByLabel('Export').selectOption({ label: 'Datenträgerüberlassung (Z3)' });
    await exports.getByLabel('Von').fill(from);
    await exports.getByLabel('Bis').fill(to);
    await exports.getByRole('button', { name: 'Export anfordern' }).click();
    await confirmStepUp(lead);
    await expect(lead.getByText(/Datenträgerüberlassung \(Z3\) beauftragt/)).toBeVisible();
    const email = `pruefung-${randomUUID().slice(0, 8)}@finanzamt.example`;
    const passwort = await prueferzugangErteilen(lead, base, {
      email,
      name: 'Anna Muster',
      von: from,
      bis: to,
      umfang: ['Umsatzsteuer-Voranmeldung', 'Einnahmenüberschussrechnung'],
    });
    await lead.context().close();

    const auditor = await loginAs(browser, email, { passwort, ziel: '/staff/pruefer' });
    const main = auditor.locator('#main-content');
    await main.getByRole('link', { name: FIXTURE_CLIENTS.voranmeldung.name, exact: true }).click();
    await expect(main.getByRole('heading', { level: 1 })).toContainText('Übersicht');
    const grant = new URL(auditor.url()).pathname;

    // Nur der Beleg der festgeschriebenen Buchung, nicht die übrigen zehn Rechnungen.
    await auditor.goto(`${grant}/belege`);
    await expect(main.getByText('1 Beleg · Seite 1 von 1', { exact: true })).toBeVisible();
    const document = main.getByRole('listitem').filter({ hasText: /RE-[0-9A-F]{6}-\d\d\.xml/ });
    const name = (await document.innerText()).match(/RE-[0-9A-F]{6}-\d\d/)![0];
    const [file] = await Promise.all([
      auditor.waitForEvent('download'),
      document.getByRole('link').click(),
    ]);
    expect(await readFile(await file.path(), 'utf8')).toContain(`<cbc:ID>${name}</cbc:ID>`);

    // Das Archiv selbst holt der Zeitplan fibu-abholung; ihn löscht die Portal-Anmeldung
    // anderer Specs aus Redis (flushRedisDb). Geprüft ist deshalb nur der Eintrag.
    await expect(async () => {
      await auditor.goto(`${grant}/exporte`);
      await expect(main.getByText(/^(1 Export|\d+ Exporte) · Seite 1 von 1$/)).toBeVisible({
        timeout: 2_000,
      });
    }).toPass({ timeout: 90_000 });
    await expect(main.getByRole('listitem').first()).toContainText('Datenträgerüberlassung (Z3)');
    await expect(main.getByRole('listitem').first()).toContainText(/Archiv SHA-256: [0-9a-f]{64}/);
    await snapshot(auditor, testInfo, '5-prueferansicht-export');
    await auditor.context().close();
  });

  test('FP-S1-N05: offene Entwürfe und nachträgliche Buchung überholen die Fassung', async ({
    browser,
  }, testInfo) => {
    const base = `/staff/clients/${fixtureClientId('voranmeldung')}/fibu`;
    const lead = await loginAs(browser, ADMIN_EMAIL);
    const label = `${MONTHS[ended.month - 1]} ${ended.year}`;
    const liste = `${base}/steuern?year=${ended.year}`;
    const row = lead.getByTestId(`vat-row-VAT_ADVANCE-${ended.period}`);

    // Ein Nachtrag im Entwurf zählt noch nicht; die Fassung bleibt gültig.
    await stapelAnlegen(lead, base, ended.period);
    await erfasseErloes(lead, `AR-${ended.period}-002`, ended.period);
    const nachtrag = lead.url();
    await lead.goto(liste);
    await expect(row).toContainText('Revision 3 von 3');
    await expect(row).not.toContainText('überholt');
    await snapshot(lead, testInfo, '6-offener-entwurf');

    // Festgeschrieben überholt er sie: Liste und Detail sagen es, geprüft wird nichts mehr.
    await lead.goto(nachtrag);
    await stapelFestschreiben(lead);
    await lead.goto(liste);
    await expect(row).toContainText(
      'überholt, bitte neu berechnen (1 Buchung seit der Berechnung)',
    );
    await row.getByRole('link', { name: MONTHS[ended.month - 1]! }).click();
    await expect(
      lead.getByText('Seit der Berechnung wurde 1 Buchung für diesen Zeitraum festgeschrieben.', {
        exact: false,
      }),
    ).toBeVisible();
    await expect(lead.getByRole('button', { name: 'Lokal gegen ELSTER prüfen' })).toBeDisabled();
    await snapshot(lead, testInfo, '7-ueberholt');

    // Neu berechnet gilt sie wieder.
    const berechnen = lead.getByRole('button', { name: 'Entwurf berechnen' });
    await gotoReady(lead, liste, berechnen);
    await berechnen.click();
    // Erst die Meldung belegt den Auftrag; ein Neuladen davor kann die Sendung abbrechen.
    await expect(
      lead.getByRole('status').filter({ hasText: `Entwurf ${label} beauftragt` }),
    ).toBeVisible();
    await expect(async () => {
      await lead.reload();
      await expect(row).toContainText('Revision 4 von 4', { timeout: 2_000 });
    }).toPass({ timeout: 90_000 });
    await expect(row).not.toContainText('überholt');

    // Nach dem Wechsel auf Vierteljahre bleiben die Monatsentwürfe auffindbar.
    await lead.goto(`${base}/einstellungen?ustjahr=${ended.year}#umsatzsteuerjahre`);
    const ustJahre = lead.getByRole('region', { name: /^Umsatzsteuerjahre/ });
    await ustJahre
      .getByRole('combobox', { name: /^Voranmeldungszeitraum/ })
      .selectOption('QUARTERLY');
    await ustJahre.getByRole('button', { name: 'Ändern' }).click();
    const frage = lead.getByRole('dialog', { name: 'Umsatzsteuerjahr ändern' });
    await expect(frage).toContainText('Bisher: monatlich. Neu: vierteljährlich.');
    await frage.getByRole('button', { name: 'Ändern' }).click();
    await expect(ustJahre.getByText(`Umsatzsteuerjahr ${ended.year} gespeichert.`)).toBeVisible();
    await expect(ustJahre).toContainText(
      `Voranmeldungen für ${ended.period} passen nicht mehr zum Voranmeldungszeitraum`,
    );
    await snapshot(lead, testInfo, '8-wechsel-auf-vierteljahre');
    await lead.goto(liste);
    const fruehere = lead.getByRole('region', { name: 'Entwürfe einer früheren Einstellung' });
    await expect(fruehere).toContainText(label);
    await expect(fruehere).toContainText('4 Revisionen');
    await snapshot(lead, testInfo, '9-fruehere-entwuerfe');
    await lead.context().close();
  });
});
