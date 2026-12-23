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
//   7. Offener Stapel und nachträgliche Buchung im selben Monat: Liste und Detail nennen
//      die Überholung, die Fassung lässt sich nicht mehr prüfen; nach der Neuberechnung
//      gilt sie wieder (FP-S1-N05). Nach dem Wechsel auf Vierteljahre bleiben die
//      Monatsentwürfe auffindbar (FP-A1-05).
// Voraussetzung: Dev-Seed, DEV_SKIP_TOTP und im Serverprozess
// ELSTER_BRIDGE_URL/ELSTER_BRIDGE_TOKEN auf die Attrappe sowie
// ELSTER_PRIVACY_NOTICE_FILE auf die Testfassung des Hinweises, wie im CI-Job
// e2e-paranoid. Es wird nichts an ELSTER übermittelt. Die Einrichtung prüft
// nur ein frischer Seed (Wiederholungsläufe: Dev-Seed neu einspielen).
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_EMAIL } from './helpers/auth';
import {
  SETUP_MESSAGE,
  confirmStepUp,
  erfasse,
  fixtureClientId,
  loginAs,
  snapshot,
  sqlText,
  stapelAnlegen,
  stapelFestschreiben,
} from './helpers/fibu';
import { psql } from './helpers/postgres';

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

  test('FP-S1-N05: offene Entwürfe und nachträgliche Buchung überholen die Fassung', async ({
    browser,
  }, testInfo) => {
    const base = `/staff/clients/${fixtureClientId('voranmeldung')}/fibu`;
    const lead = await loginAs(browser, ADMIN_EMAIL);
    const liste = `${base}/steuern?year=${ended.year}`;
    const row = lead.getByTestId(`vat-row-VAT_ADVANCE-${ended.period}`);

    // Ein Nachtrag im Entwurf zählt noch nicht; die Fassung bleibt gültig.
    await stapelAnlegen(lead, base, ended.period);
    await erfasseErloes(lead, `AR-${ended.period}-002`, ended.period);
    const nachtrag = lead.url();
    await lead.goto(liste);
    await expect(row).toContainText('Revision 2 von 2');
    await expect(row).not.toContainText('überholt');
    await snapshot(lead, testInfo, '5-offener-entwurf');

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
    await snapshot(lead, testInfo, '6-ueberholt');

    // Neu berechnet gilt sie wieder.
    await lead.goto(liste);
    await lead.getByRole('button', { name: 'Entwurf berechnen' }).click();
    await expect(async () => {
      await lead.reload();
      await expect(row).toContainText('Revision 3 von 3', { timeout: 2_000 });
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
    await snapshot(lead, testInfo, '7-wechsel-auf-vierteljahre');
    await lead.goto(liste);
    const fruehere = lead.getByRole('region', { name: 'Entwürfe einer früheren Einstellung' });
    await expect(fruehere).toContainText(`${MONTHS[ended.month - 1]} ${ended.year}`);
    await expect(fruehere).toContainText('3 Revisionen');
    await snapshot(lead, testInfo, '8-fruehere-entwuerfe');
    await lead.context().close();
  });
});
