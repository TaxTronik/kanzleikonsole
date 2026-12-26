// Fachkatalog: FIBU-AKTEUR-001, FIBU-POST-FOUREYES-001, FIBU-POST-STEPUP-001,
// FIBU-POST-BALANCE-001, FIBU-POST-IMMUTABLE-001, FIBU-EUER-001,
// FIBU-EXPORT-DATEV-001, FIBU-DIENST-001; im Dienst FIBU-AFA-001.
//
// Finanzbuchführung der Kanzlei gegen den echten fibu-Dienst (F6, ADR 0016).
// Quelle: Spec 24-fibu des Modulstands 76ca3380 (ADR 0015, M4), umgestellt auf
// den Dienst:
//   0. Einrichtung des Fixture-Mandanten mit DATEV-Kopfdaten (erneute
//      Anmeldung FIBU_SETTINGS); die Übersicht ersetzt das Formular, die
//      Erfolgsmeldung übersteht das Neuladen der Seite und gehört zur Aktion.
//   1. Die Erfasserin (nur FIBU_BOOK) legt den Monatsstapel an, erfasst eine
//      manuelle Buchung und gibt den Stapel zur Prüfung. Festschreiben kann
//      sie nicht.
//   2. Die Leitung schreibt als zweite Person fest (Vier-Augen-Prinzip,
//      erneute Anmeldung FIBU_BATCH_POST), die Erfasserin storniert (FIBU_REVERSAL);
//      die Leitung fordert EÜR und DATEV-Buchungsstapel an (FIBU_EXPORT).
//   3. Neubuchung im Korrekturstapel: Zeilen des Originals übernehmen, Steuerregel
//      je Zeile wählen; ein Storno mit Neubuchung lässt sich nicht löschen, nach dem
//      Festschreiben des Stornos kommt die Neubuchung in einen eigenen Stapel. Ein
//      leerer Entwurf lässt sich löschen. Eine Seite hinter dem Ende zeigt die letzte (FIBU-DIENST-001).
//   4. Inhaber erfassen, Privatentnahme buchen (einzige Person vorgewählt), beim Kauf
//      eines Anlageguts aus der Buchungsmaske anlegen, AfA buchen, Abgang erfassen
//      und widerrufen (FIBU-DIENST-001).
//   5. Eingerichtet ab dem Vorjahr: Die Übersicht nennt das fehlende Umsatzsteuerjahr,
//      das neue Wirtschaftsjahr fragt seines ab (FP-A2-09). Zweiter Betrieb: Beginnmonat
//      verschieben, nach einer Buchung Ablehnung mit Grund (FP-G1-N01), Kontenliste je
//      Betrieb (FP-A2-14), Betrieb am Bankkonto (FP-A2-13). Prüfung ohne und mit Hinweis
//      (FP-A3-06), Z3 und Dossier über alle Betriebe (FP-V4-N02).
// Quelldaten und Belegzuordnung des Modulstands entfallen: Quellimport und
// Belege laufen in F6 über fibu-Aufträge und den Konsole-Worker, der im Job
// e2e-paranoid nicht läuft (Prüfbericht docs/reviews/2026-12-17-fibu-oberflaeche.md).
// Mandanten kommen aus dem Dev-Seed (packages/db/seeds/fibu-e2e.ts): fibu
// kennt nur zugelassene Mandanten, und eine GwG-Freigabe entsteht nicht per
// SQL. Die Fälle 0 und 5 prüft deshalb nur ein frischer Seed; das Buchen nutzt
// je Lauf einen freien Monat.
import { expect, test, type Locator } from '@playwright/test';
import { ADMIN_EMAIL } from './helpers/auth';
import {
  BOOKER_EMAIL,
  BOOKER_NAME,
  FIXTURE_CLIENTS,
  SETUP_MESSAGE,
  berlinToday,
  confirmStepUp,
  ensureLedger,
  erfasse,
  fixtureClientId,
  freeMonth,
  loginAs,
  setupLedger,
  snapshot,
  stapelAnlegen,
  stapelFestschreiben,
} from './helpers/fibu';

test.describe('Finanzbuchführung gegen den fibu-Dienst (F6)', () => {
  test.setTimeout(300_000);

  test('Einrichtung: Übersicht ersetzt das Formular, die Meldung bleibt bis zum Neuladen', async ({
    browser,
  }, testInfo) => {
    const clientId = fixtureClientId('einrichtung');
    const lead = await loginAs(browser, ADMIN_EMAIL);
    await lead.goto(`/staff/clients/${clientId}/fibu`);
    await expect(
      lead.getByRole('button', { name: 'Buchhaltung einrichten' }),
      'Fixture-Mandant ist schon eingerichtet: Dev-Seed neu einspielen',
    ).toBeVisible();
    await setupLedger(lead, clientId);
    await expect(lead.getByText(/DATEV\s+29098\/55555/)).toBeVisible();
    await snapshot(lead, testInfo, '0-einrichtung');
    await lead.reload();
    await expect(lead.getByText('Stapel im Entwurf')).toBeVisible();
    await expect(lead.getByText(SETUP_MESSAGE)).toHaveCount(0);
    await lead.context().close();
  });

  test('Erfassen, Vier-Augen-Festschreiben, Storno, EÜR- und DATEV-Export', async ({
    browser,
  }, testInfo) => {
    const { name } = FIXTURE_CLIENTS.buchung;
    const clientId = fixtureClientId('buchung');
    const base = `/staff/clients/${clientId}/fibu`;
    const today = berlinToday();

    const lead = await loginAs(browser, ADMIN_EMAIL);
    await ensureLedger(lead, clientId);
    const monthKey = await freeMonth(lead, clientId);
    const day = `${monthKey}-01`;
    const reference = `AR-${monthKey}-001`;

    // 1. Erfassung durch die Mitarbeiterin (FIBU_BOOK, ohne FIBU_POST).
    const booker = await loginAs(browser, BOOKER_EMAIL);
    await booker.goto(`${base}/buchungen`);
    await booker
      .getByRole('combobox', { name: /^Wirtschaftsjahr/ })
      .selectOption(String(today.year));
    await booker.getByRole('combobox', { name: /^Zeitraum/ }).selectOption(monthKey);
    await Promise.all([
      booker.waitForURL(new RegExp(`${base}/buchungen/[0-9a-f-]{36}$`)),
      booker.getByRole('button', { name: 'Stapel anlegen' }).click(),
    ]);
    const batchUrl = booker.url();
    await booker.getByRole('button', { name: 'Manuelle Buchung' }).click();
    const manual = booker.getByRole('dialog').filter({ hasText: 'Manuelle Buchung' });
    await manual.getByLabel('Belegnummer').fill(reference);
    await manual.getByLabel('Buchungsdatum').fill(day);
    await manual.getByLabel('Belegdatum').fill(day);
    await manual.getByLabel('Leistungsdatum').fill(day);
    // Bankbuchung: EÜR zum Zahlungstag (unbar auf einem Geldkonto weist fibu ab).
    await manual.getByRole('combobox', { name: /^EÜR-Wirkung/ }).selectOption('PAYMENT');
    await manual.getByRole('textbox', { name: 'Zahlungstag' }).fill(day);
    await manual.getByLabel('Buchungstext').fill('Beratungsleistung Beispiel GmbH');
    await manual.getByLabel('Konto Zeile 1').fill('1200');
    await manual.getByLabel('Soll Zeile 1').fill('119,00');
    await manual.getByLabel('Konto Zeile 2').fill('8400');
    await manual.getByLabel('Haben Zeile 2').fill('119,00');
    await expect(manual.getByText('Soll = Haben')).toBeVisible();
    await manual.getByRole('button', { name: 'Buchung erfassen' }).click();
    await expect(booker.getByText(`Buchung ${reference} erfasst.`)).toBeVisible();
    const journal = booker.getByRole('region', { name: 'Journal des Stapels' });
    await expect(journal).toContainText(reference);
    await expect(booker.getByRole('button', { name: 'Festschreiben' })).toHaveCount(0);
    await booker.getByRole('button', { name: 'Zur Prüfung geben' }).click();
    await expect(booker.getByText('Der Stapel ist jetzt in Prüfung.')).toBeVisible();
    await expect(booker.getByText(`zur Prüfung gegeben von ${BOOKER_NAME}`)).toBeVisible();
    await snapshot(booker, testInfo, '1-in-pruefung');

    // 2. Festschreiben durch die Leitung als zweite Person (Vier-Augen-Prinzip).
    await lead.goto(batchUrl);
    await lead.getByRole('button', { name: 'Festschreiben' }).click();
    const confirm = lead.getByRole('dialog').filter({ hasText: 'endgültig festschreiben' });
    await confirm.getByRole('button', { name: 'Festschreiben' }).click();
    await confirmStepUp(lead);
    await expect(
      lead.getByText(/Der Stapel ist festgeschrieben: 1 Journalnummer\(n\)/),
    ).toBeVisible();
    await expect(lead.getByText(/Selbstfreigabe/)).toHaveCount(0);
    await expect(lead.getByText(/festgeschrieben von Admin/)).toBeVisible();
    await snapshot(lead, testInfo, '2-festgeschrieben');

    // Storno (erneute Anmeldung); die Gegenbuchung entsteht im Korrekturstapel. Die
    // Erfasserin storniert, damit die Leitung auch das Storno festschreiben kann.
    await booker.goto(batchUrl);
    await journal.getByRole('button', { name: 'Stornieren …' }).click();
    const reversal = booker.getByRole('dialog').filter({ hasText: 'Buchung stornieren' });
    await reversal.getByLabel('Begründung').fill('Falsches Erlöskonto, Neubuchung folgt');
    await reversal.getByRole('button', { name: /Stornieren \(erneute Anmeldung\)/ }).click();
    await confirmStepUp(booker);
    await expect(
      reversal.getByText(
        /^Storno erstellt\. Die Gegenbuchung liegt in einem eigenen Korrekturstapel/,
      ),
    ).toBeVisible();
    await reversal.getByRole('link', { name: 'Korrekturstapel öffnen' }).click();
    await expect(journal).toContainText(`ST-${reference}`);
    await lead.goto(booker.url());
    await expect(lead.getByText('Storno', { exact: true }).first()).toBeVisible();
    await snapshot(lead, testInfo, '3-korrekturstapel');

    // Neubuchung mit den Zeilen des Originals und einer Steuerregel je Zeile.
    await lead.getByRole('button', { name: 'Neubuchung erfassen' }).click();
    const rebooking = lead.getByRole('dialog').filter({ hasText: 'Neubuchung nach Storno' });
    await expect(rebooking.getByText(`stornierten Original ${reference}.`)).toBeVisible();
    await expect(rebooking.getByLabel('Haben Zeile 2')).toHaveValue('');
    await rebooking.getByRole('button', { name: 'Zeilen des Originals übernehmen' }).click();
    await expect(rebooking.getByLabel('Haben Zeile 2')).toHaveValue('119,00');
    await expect(rebooking.getByText(/^Ohne Steuerangabe: Zeile 2/)).toBeVisible();
    await rebooking.getByLabel('Steuerregel Zeile 2').selectOption('NO_TAX');
    await expect(rebooking.getByText(/^Ohne Steuerangabe: Zeile 2/)).toHaveCount(0);
    await rebooking.getByRole('button', { name: 'Buchung erfassen' }).click();
    await expect(lead.getByText(`Buchung ${reference}-N erfasst.`)).toBeVisible();
    const correction = lead.getByRole('region', { name: 'Journal des Stapels' });
    await expect(correction).toContainText('Steuer: Nicht steuerbar');
    await correction
      .getByRole('row')
      .filter({ hasText: `ST-${reference}` })
      .getByRole('button', { name: 'Löschen' })
      .click();
    await lead.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
    await expect(
      lead.getByText(`Zu diesem Storno gibt es die Neubuchung ${reference}-N.`, { exact: false }),
    ).toBeVisible();
    await snapshot(lead, testInfo, '3-neubuchung');

    // Wird das Storno ohne Neubuchung festgeschrieben, bleibt sie möglich und bekommt einen
    // eigenen Stapel.
    const rebooked = correction.getByRole('row').filter({ hasText: `${reference}-N` });
    await rebooked.getByRole('button', { name: 'Löschen' }).click();
    await lead.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
    await expect(rebooked).toHaveCount(0);
    await booker.reload();
    await booker.getByRole('button', { name: 'Zur Prüfung geben' }).click();
    await expect(booker.getByText('Der Stapel ist jetzt in Prüfung.')).toBeVisible();
    await booker.context().close();
    await lead.reload();
    await expect(
      lead.getByText(`Ohne Neubuchung in diesem Stapel: ST-${reference}.`, { exact: false }),
    ).toBeVisible();
    await lead.getByRole('button', { name: 'Festschreiben' }).click();
    await confirm.getByRole('button', { name: 'Festschreiben' }).click();
    await confirmStepUp(lead);
    await expect(lead.getByText(/^Der Stapel ist festgeschrieben: 1 Journalnummer/)).toBeVisible();
    await lead.getByRole('button', { name: 'Neubuchung erfassen' }).click();
    await expect(rebooking.getByText(/kommt in einen neuen Stapel/)).toBeVisible();
    await rebooking.getByRole('button', { name: 'Zeilen des Originals übernehmen' }).click();
    await rebooking.getByLabel('Steuerregel Zeile 2').selectOption('NO_TAX');
    await rebooking.getByRole('button', { name: 'Buchung erfassen' }).click();
    await lead.getByRole('link', { name: 'Stapel der Neubuchung öffnen' }).click();
    await expect(
      lead.getByRole('heading', { name: `Neubuchung ${reference}`, exact: true }),
    ).toBeVisible();
    await expect(correction).toContainText(`${reference}-N`);
    await snapshot(lead, testInfo, '3-neubuchung-nach-festschreiben');

    // Ein leerer Entwurf lässt sich löschen; danach steht wieder die Liste da.
    await lead.goto(`${base}/buchungen?seite=99`);
    await expect(lead.getByRole('link', { name: `Storno ${reference}` })).toBeVisible();
    await Promise.all([
      lead.waitForURL(new RegExp(`${base}/buchungen/[0-9a-f-]{36}$`)),
      lead.getByRole('button', { name: 'Stapel anlegen' }).click(),
    ]);
    const draftUrl = lead.url();
    await lead.getByRole('button', { name: 'Stapel löschen' }).click();
    await lead.getByRole('dialog').getByRole('button', { name: 'Stapel löschen' }).click();
    await expect(lead.getByText(/^Der Stapel ist gelöscht\./)).toBeVisible();
    await expect(lead.locator(`a[href="${new URL(draftUrl).pathname}"]`)).toHaveCount(0);

    // EÜR und DATEV-Buchungsstapel (Aufträge an fibu, DATEV mit erneuter Anmeldung).
    await lead.goto(`${base}/jahresabschluss`);
    const euer = lead.getByRole('region', { name: 'Einnahmenüberschussrechnung' });
    await euer.getByLabel('Wirtschaftsjahr').fill(String(today.year));
    await euer.getByRole('button', { name: 'EÜR berechnen' }).click();
    await expect(lead.getByText(`EÜR ${today.year} beauftragt`, { exact: false })).toBeVisible();
    const exporte = lead.getByRole('region', { name: 'Exporte' });
    await exporte.getByLabel('Export').selectOption('DATEV_EXTF');
    await exporte.getByLabel('Von').fill(day);
    await exporte.getByLabel('Bis').fill(day);
    await exporte.getByRole('button', { name: 'Export anfordern' }).click();
    await confirmStepUp(lead);
    await expect(lead.getByText(/DATEV-Buchungsstapel \(EXTF\) beauftragt/)).toBeVisible();
    await lead.reload();
    await expect(
      lead
        .getByRole('region', { name: 'Exporte' })
        .getByRole('cell', { name: /DATEV-Buchungsstapel \(EXTF\)/ })
        .first(),
    ).toBeVisible();
    await snapshot(lead, testInfo, '4-jahresabschluss');

    // Arbeitsliste über alle Mandanten.
    await lead.goto('/staff/fibu');
    // Eindeutig über das Ziel: Namen sind in der Kanzlei nicht eindeutig.
    const eintrag = lead.locator(`a[href="${base}"]`).filter({ hasText: name });
    await expect(eintrag).toBeVisible();
    await lead.context().close();
  });

  test('Inhaber und Anlagegut: Entnahme, Kauf, AfA, Abgang und Widerruf', async ({
    browser,
  }, testInfo) => {
    // Eigener Mandant: Im Januar gibt es je Mandant nur einen freien Monat.
    const clientId = fixtureClientId('anlagen');
    const base = `/staff/clients/${clientId}/fibu`;
    const today = berlinToday();
    const lead = await loginAs(browser, ADMIN_EMAIL);
    await ensureLedger(lead, clientId);
    const monthKey = await freeMonth(lead, clientId);
    const day = `${monthKey}-01`;
    const inventory = `INV-${monthKey}`;
    const asset = `${inventory} Schreibtisch Muster`;

    // Inhaber: einmal erfassen; ein Wiederholungslauf findet ihn vor.
    await lead.goto(`${base}/gesellschafter`);
    await expect(lead.getByRole('heading', { name: 'Gesellschafter und Inhaber' })).toBeVisible();
    if (await lead.getByText('Noch keine Person erfasst.', { exact: false }).isVisible()) {
      await expect(lead.getByLabel('Kürzel')).toHaveValue('01');
      await lead.getByLabel('Name', { exact: true }).fill('Anna Muster');
      await lead.getByLabel('Beteiligt ab').fill(`${today.year}-01-01`);
      await lead.getByRole('button', { name: 'Person erfassen' }).click();
      await expect(lead.getByText(/^Anna Muster ist erfasst/)).toBeVisible();
    }
    await expect(lead.getByRole('row').filter({ hasText: 'Anna Muster' })).toBeVisible();

    // Privatentnahme: Die einzige Person steht nach der Wahl des Kontos in der Zeile.
    await lead.goto(`${base}/buchungen`);
    await lead.getByRole('combobox', { name: /^Wirtschaftsjahr/ }).selectOption(String(today.year));
    await lead.getByRole('combobox', { name: /^Zeitraum/ }).selectOption(monthKey);
    await Promise.all([
      lead.waitForURL(new RegExp(`${base}/buchungen/[0-9a-f-]{36}$`)),
      lead.getByRole('button', { name: 'Stapel anlegen' }).click(),
    ]);
    const manual = lead.getByRole('dialog').filter({ hasText: 'Manuelle Buchung' });
    const bankPayment = async (reference: string, text: string, account: string, eur: string) => {
      await lead.getByRole('button', { name: 'Manuelle Buchung' }).click();
      await manual.getByLabel('Belegnummer').fill(reference);
      await manual.getByLabel('Buchungsdatum').fill(day);
      await manual.getByLabel('Belegdatum').fill(day);
      await manual.getByRole('combobox', { name: /^EÜR-Wirkung/ }).selectOption('PAYMENT');
      await manual.getByRole('textbox', { name: 'Zahlungstag' }).fill(day);
      await manual.getByLabel('Buchungstext').fill(text);
      await manual.getByLabel('Konto Zeile 1').fill(account);
      await manual.getByLabel('Soll Zeile 1').fill(eur);
      await manual.getByLabel('Konto Zeile 2').fill('1200');
      await manual.getByLabel('Haben Zeile 2').fill(eur);
    };
    await bankPayment(`PE-${monthKey}`, 'Privatentnahme', '1800', '500,00');
    await expect(
      manual.getByLabel('Gesellschafter bzw. Inhaber Zeile 1').locator('option:checked'),
    ).toHaveText('01 Anna Muster');
    await manual.getByRole('button', { name: 'Buchung erfassen' }).click();
    await expect(lead.getByText(`Buchung PE-${monthKey} erfasst.`)).toBeVisible();

    // Privatnutzung: Der Hinweis nennt den Weg, den fibu annimmt (Art, Tag, Nachweis).
    await lead.getByRole('button', { name: 'Manuelle Buchung' }).click();
    await manual.getByLabel('Belegnummer').fill(`PN-${monthKey}`);
    await manual.getByLabel('Buchungsdatum').fill(day);
    await manual.getByLabel('Buchungstext').fill('Private Fahrzeugnutzung');
    await manual.getByLabel('Konto Zeile 1').fill('1800');
    await manual.getByLabel('Soll Zeile 1').fill('100,00');
    await manual.getByLabel('Konto Zeile 2').fill('8924');
    await manual.getByLabel('Haben Zeile 2').fill('100,00');
    await manual.getByLabel('Steuerregel Zeile 2').selectOption('NO_TAX');
    await expect(manual.getByText(/^Unbar auf Zeile 2 .*„unbar, angesetzt“/)).toBeVisible();
    await manual
      .getByRole('combobox', { name: /^EÜR-Wirkung/ })
      .selectOption('NON_CASH_RECOGNIZED');
    await manual.getByLabel('Art des Vorgangs').selectOption('WITHDRAWAL_USE');
    await manual.getByLabel('Tag der Entnahme oder Zahlung').fill(day);
    await manual.getByLabel('Nachweis der Bewertung').fill('Beispielwert für den Test');
    await manual.getByRole('button', { name: 'Buchung erfassen' }).click();
    await expect(lead.getByText(`Buchung PN-${monthKey} erfasst.`)).toBeVisible();
    await expect(lead.getByText('EÜR: unbar, angesetzt').first()).toBeVisible();

    // Kauf: Das fehlende Anlagegut entsteht in einem neuen Tab, die Eingaben bleiben stehen.
    await bankPayment(`ER-${monthKey}`, 'Kauf Schreibtisch', '0410', '1.200,00');
    const [form] = await Promise.all([
      lead.context().waitForEvent('page'),
      manual.getByRole('link', { name: 'Anlagegut anlegen (neuer Tab)' }).click(),
    ]);
    await form.getByLabel('Inventarnummer').fill(inventory);
    await form.getByLabel('Bezeichnung').fill('Schreibtisch Muster');
    await form.getByLabel('Anschaffung am').fill(day);
    await form.getByLabel('Anschaffungskosten (EUR)').fill('1.200,00');
    await form.getByLabel('Beweglich?').selectOption('JA');
    await form.getByLabel('Selbständig nutzbar?').selectOption('JA');
    await form.getByLabel('Abschreibungsmethode').selectOption('LINEAR');
    await form.getByLabel('Nutzungsdauer in Monaten').fill('24');
    await form.getByLabel('Nachweis', { exact: true }).fill('Beispielwert für den Test');
    await form.getByRole('button', { name: 'Anlagegut anlegen' }).click();
    await expect(form.getByText(`${asset} ist angelegt`, { exact: false })).toBeVisible();
    await snapshot(form, testInfo, '5-anlagegut-angelegt');
    await form.getByRole('link', { name: 'AfA-Plan ansehen' }).click();
    await expect(form.getByRole('heading', { name: asset })).toBeVisible();

    await manual.getByRole('button', { name: 'Liste neu laden' }).click();
    await manual.getByLabel('Anlagegut Zeile 1').selectOption({ label: asset });
    await expect(manual.getByLabel('Buchungstext')).toHaveValue('Kauf Schreibtisch');
    await manual.getByRole('button', { name: 'Buchung erfassen' }).click();
    await expect(lead.getByText(`Buchung ER-${monthKey} erfasst.`)).toBeVisible();

    // AfA des Anschaffungsmonats: unbar, genau die Zeile des Plans.
    const depreciation = form.getByRole('region', { name: 'AfA buchen' });
    await depreciation.getByLabel('Offene AfA bis einschließlich').selectOption({ index: 0 });
    await expect(depreciation.getByText(/^Eine AfA-Zeile .* zusammen 50,00\s€$/)).toBeVisible();
    await depreciation.getByLabel('AfA-Konto (Soll)').selectOption('4830');
    await depreciation.getByLabel('Anlagekonto (Haben)').selectOption('0410');
    await depreciation.getByRole('button', { name: 'AfA buchen' }).click();
    await expect(form.getByText(/^Die AfA ist als Entwurf gebucht\./)).toBeVisible();
    const plan = form.getByRole('region', { name: 'AfA-Plan' });
    await expect(plan.getByRole('row').nth(1)).toContainText(/50,00\s€/);

    // Abgang und Widerruf; danach gilt der Plan wieder ganz.
    const years = await plan.getByRole('row').count();
    await form.getByRole('button', { name: 'Abgang erfassen' }).click();
    const disposal = form.getByRole('dialog').filter({ hasText: 'Abgang erfassen' });
    await disposal.getByLabel('Tag des Abgangs').fill(day);
    await disposal.getByLabel('Art des Abgangs').selectOption('SALE');
    await disposal.getByLabel('Nachweis').fill('Kaufvertrag');
    await disposal.getByRole('button', { name: 'Abgang erfassen' }).click();
    await expect(form.getByText(`Der Abgang von ${asset} ist erfasst.`)).toBeVisible();
    await expect(form.getByText('Restbuchwert beim Abgang (Betriebsausgabe)')).toBeVisible();
    await expect(plan.getByRole('row')).toHaveCount(2);
    await snapshot(form, testInfo, '5-abgang');
    await form.getByRole('button', { name: 'Abgang widerrufen' }).click();
    const revocation = form.getByRole('dialog').filter({ hasText: 'Abgang widerrufen' });
    await revocation.getByLabel('Begründung').fill('Falsches Anlagegut gewählt');
    await revocation.getByRole('button', { name: 'Abgang widerrufen' }).click();
    await expect(
      form.getByText(`Der Abgang von ${asset} ist widerrufen.`, { exact: false }),
    ).toBeVisible();
    await expect(plan.getByRole('row')).toHaveCount(years);

    // Ein Link der Seite fragt, bevor er ungespeicherte Angaben verwirft.
    const heading = form.getByRole('heading', { name: asset, exact: true });
    await form.getByRole('link', { name: 'Angaben ändern' }).click();
    await form.getByLabel('Bezeichnung').fill('Tisch');
    const discard = form.getByRole('dialog').filter({ hasText: 'noch nicht gespeichert' });
    await form.getByRole('link', { name: 'Zurück zum Anlagegut' }).click();
    await discard.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(form.getByLabel('Bezeichnung')).toHaveValue('Tisch');
    await form.getByRole('link', { name: 'Zurück zum Anlagegut' }).click();
    await discard.getByRole('button', { name: 'Ohne Speichern fortfahren' }).click();
    await expect(heading).toBeVisible();

    // Mit Buchungen lässt sich das Anlagegut nicht löschen; der Grund steht im Dialog.
    await form.getByRole('button', { name: 'Löschen', exact: true }).click();
    const removal = form.getByRole('dialog').filter({ hasText: 'Anlagegut löschen' });
    await removal.getByLabel('Begründung').fill('Doppelt erfasst');
    await removal.getByRole('button', { name: 'Anlagegut löschen' }).click();
    await expect(removal.getByRole('alert')).toContainText('Buchungen nennen das Anlagegut.');
    await lead.context().close();
  });

  test('Jahreswechsel, zweiter Betrieb, Exporte über alle Betriebe und Prüfungen', async ({
    browser,
  }, testInfo) => {
    const { name: firma } = FIXTURE_CLIENTS.abschluss;
    const clientId = fixtureClientId('abschluss');
    const base = `/staff/clients/${clientId}/fibu`;
    const today = berlinToday();
    const folgejahr = today.year + 1;
    const lead = await loginAs(browser, ADMIN_EMAIL);
    await setupLedger(lead, clientId, { erstesJahr: today.year - 1 });

    const jahrAnlegen = async (betrieb: string, jahr: number) => {
      await lead.goto(`${base}/jahresabschluss`);
      const bereich = lead.getByRole('region', { name: 'Wirtschaftsjahr anlegen' });
      await bereich.getByRole('combobox', { name: /^Betrieb/ }).selectOption({ label: betrieb });
      await bereich.getByLabel('Jahr des Beginns').fill(String(jahr));
      await bereich.getByRole('button', { name: 'Wirtschaftsjahr anlegen' }).click();
      await expect(bereich.getByText('Wirtschaftsjahr angelegt.')).toBeVisible();
    };
    const ustJahrSpeichern = async (bereich: Locator, jahr: number) => {
      await expect(bereich.getByLabel('Kalenderjahr')).toHaveValue(String(jahr));
      await bereich
        .getByRole('combobox', { name: /^Voranmeldungszeitraum/ })
        .selectOption('QUARTERLY');
      await bereich.getByRole('button', { name: 'Speichern' }).click();
      await expect(lead.getByText(`Umsatzsteuerjahr ${jahr} gespeichert.`)).toBeVisible();
    };

    // Eingerichtet ab dem Vorjahr: Die Übersicht nennt das fehlende laufende Umsatzsteuerjahr
    // und führt zum vorbelegten Formular.
    const hinweis = lead.getByRole('region', { name: 'Fehlende Umsatzsteuerjahre' });
    await expect(hinweis).toContainText(`Für ${today.year} ist kein Umsatzsteuerjahr angelegt.`);
    await snapshot(lead, testInfo, '6-umsatzsteuerjahr-uebersicht');
    await hinweis.getByRole('link', { name: `Umsatzsteuerjahr ${today.year} anlegen` }).click();
    await ustJahrSpeichern(lead.getByRole('region', { name: /^Umsatzsteuerjahre/ }), today.year);
    await lead.goto(base);
    await expect(lead.getByText('Stapel im Entwurf')).toBeVisible();
    await expect(hinweis).toHaveCount(0);

    // Nach der Anlage eines Wirtschaftsjahres fragt die Seite nur ab, was wirklich fehlt.
    const nachfrage = lead.getByRole('region', { name: 'Umsatzsteuerjahr anlegen' });
    await jahrAnlegen(firma, today.year);
    await expect(nachfrage).toHaveCount(0);
    await jahrAnlegen(firma, folgejahr);
    await expect(nachfrage).toContainText(`Für ${folgejahr} fehlt noch das Umsatzsteuerjahr.`);
    await snapshot(lead, testInfo, '6-umsatzsteuerjahr-nachfrage');
    await ustJahrSpeichern(nachfrage, folgejahr);

    // Zweiter Betrieb: Der Beginnmonat lässt sich ändern, solange nichts erfasst ist; das
    // Wirtschaftsjahr zieht mit.
    await lead.goto(`${base}/einstellungen`);
    await lead.getByLabel('Bezeichnung').fill('Hofladen');
    await lead.getByRole('button', { name: 'Betrieb anlegen' }).click();
    await expect(lead.getByText(/^Betrieb angelegt\./)).toBeVisible();
    await jahrAnlegen('Hofladen', today.year);
    const beginnSetzen = async (betrieb: string, kurzform: string, monat: string) => {
      await lead.goto(`/staff/clients/${clientId}/taxone/betreuung`);
      await expect(lead.getByText(/solange zum Betrieb noch nichts erfasst ist/)).toBeVisible();
      await lead.getByRole('button', { name: `${betrieb} bearbeiten` }).click();
      // fibu setzt den Namen als Kurzform ein; erlaubt sind höchstens zwölf Zeichen.
      await lead.getByLabel('Kurzform').fill(kurzform);
      await lead
        .getByRole('combobox', { name: 'Wirtschaftsjahr beginnt im' })
        .selectOption({ label: monat });
      await lead.getByRole('button', { name: 'Betrieb speichern' }).click();
    };
    await beginnSetzen('Hofladen', 'Hofladen', 'Juli');
    await expect(lead.getByText(/Wirtschaftsjahr ab Juli/)).toBeVisible();
    const verschoben = `Hofladen · ${today.year} (01.07.${today.year}–30.06.${folgejahr})`;
    await lead.goto(`${base}/konten`);
    await lead.getByRole('combobox', { name: /^Wirtschaftsjahr/ }).selectOption({
      label: verschoben,
    });
    await lead.getByRole('button', { name: 'Anzeigen' }).click();
    await expect(
      lead.getByRole('heading', { name: `Konten · Wirtschaftsjahr ${verschoben}` }),
    ).toBeVisible();
    await expect(lead.getByText(/^Angezeigt werden 1 bis 200 von \d+ Konten\./)).toBeVisible();
    await snapshot(lead, testInfo, '7-konten-zweiter-betrieb');

    // Bankkonto mit Betrieb: Die Umsätze gehören dem zweiten Betrieb (FP-A2-13).
    await lead.goto(`/staff/clients/${clientId}/taxone`);
    await lead.getByLabel('Bezeichnung').fill('Ladenkonto');
    await lead.getByLabel('IBAN').fill('DE02120300000000202051');
    await lead.getByRole('button', { name: 'Bankkonto anlegen' }).click();
    const betriebAmKonto = lead.getByRole('combobox', { name: 'Betrieb für Ladenkonto' });
    await betriebAmKonto.selectOption({ label: 'Hofladen' });
    // Das Feld zeigt den Stand des Servers: Erst nach dem Speichern steht dort der Betrieb.
    // Ein früherer Seitenwechsel bricht die Server-Aktion ab.
    await expect(betriebAmKonto.locator('option:checked')).toHaveText('Hofladen');
    await expect(betriebAmKonto).toBeEnabled();
    await lead.goto(`${base}/einstellungen`);
    await expect(
      lead.getByRole('region', { name: 'Bankkonten' }).getByRole('listitem'),
    ).toContainText('Betrieb Hofladen');

    // Mit einer Buchung steht der Beginn fest; die Seite nennt den Grund des Dienstes.
    const monat = `${today.year}-${String(today.month).padStart(2, '0')}`;
    await stapelAnlegen(lead, base, monat);
    await erfasse(lead, `AB-${monat}-001`, `${monat}-01`, 'Beratungsleistung Beispiel GmbH', [
      { konto: '1200', soll: '1190,00' },
      { konto: '8400', haben: '1000,00', schluessel: '3' },
      { konto: '1776', haben: '190,00' },
    ]);
    await stapelFestschreiben(lead);
    await beginnSetzen(firma, 'Abschluss', 'Juli');
    await expect(
      lead.getByRole('alert').filter({ hasText: 'Der Beginnmonat lässt sich nicht mehr ändern' }),
    ).toBeVisible();
    await snapshot(lead, testInfo, '7-beginnmonat-abgelehnt');

    // Prüfungen: Die Schnellprüfung findet nichts und sagt, was sie nicht gelesen hat; die
    // Vollprüfung nennt das Anlagegut ohne Beleg.
    await lead.goto(`${base}/anlagen/neu`);
    await lead
      .getByRole('combobox', { name: 'Betrieb', exact: true })
      .selectOption({ label: firma });
    await lead.getByLabel('Inventarnummer').fill('INV-1');
    await lead.getByLabel('Bezeichnung').fill('Regal Muster');
    await lead.getByLabel('Anschaffung am').fill(`${monat}-01`);
    await lead.getByLabel('Anschaffungskosten (EUR)').fill('1.200,00');
    await lead.getByLabel('Beweglich?').selectOption('JA');
    await lead.getByLabel('Selbständig nutzbar?').selectOption('JA');
    await lead.getByLabel('Abschreibungsmethode').selectOption('LINEAR');
    await lead.getByLabel('Nutzungsdauer in Monaten').fill('24');
    await lead.getByLabel('Nachweis', { exact: true }).fill('Beispielwert für den Test');
    await lead.getByRole('button', { name: 'Anlagegut anlegen' }).click();
    await expect(lead.getByText('Regal Muster ist angelegt', { exact: false })).toBeVisible();
    // fibu prüft nach dem Festschreiben auch von selbst; der Zeitraum bis zum Monatsende
    // gehört nur zu den hier gestarteten Prüfungen.
    const monatsende = `${monat}-${String(new Date(Date.UTC(today.year, today.month, 0)).getUTCDate())}`;
    const kurz = (iso: string) => iso.split('-').reverse().join('.');
    const pruefen = async (art: 'QUICK' | 'FULL', umfang: string): Promise<Locator> => {
      await lead.goto(`${base}/pruefung`);
      await lead.getByRole('combobox', { name: /^Umfang/ }).selectOption(art);
      await lead.getByLabel('Von', { exact: true }).fill(`${monat}-01`);
      await lead.getByLabel('Bis', { exact: true }).fill(monatsende);
      await lead.getByRole('button', { name: 'Prüfung starten' }).click();
      await expect(lead.getByText(/^Prüfung beauftragt/)).toBeVisible();
      const fall = lead
        .getByRole('article')
        .filter({ hasText: `${umfang} · ${kurz(`${monat}-01`)}–${kurz(monatsende)}` });
      await expect(async () => {
        await lead.reload();
        await expect(fall).toContainText('Abgeschlossen', { timeout: 2_000 });
      }).toPass({ timeout: 90_000 });
      return fall;
    };
    const schnell = await pruefen('QUICK', 'Schnellprüfung');
    await expect(schnell).toContainText(
      /Gelesen wurden Quelldatensätze \([\d.]+\) und Buchungen \([\d.]+\)\. Nicht gelesen: Belege/,
    );
    await expect(schnell).toContainText('Keine Hinweise.');
    const voll = await pruefen('FULL', 'Vollprüfung');
    await expect(voll).toContainText('Anlagegut ohne Ursprungsbeleg');
    await expect(voll).not.toContainText('Keine Hinweise.');
    await snapshot(lead, testInfo, '8-pruefungen');

    // Exporte über alle Betriebe; bei zweien ist die Wahl ausdrücklich zu treffen.
    for (const [art, bezeichnung] of [
      ['GOBD_Z3', 'Datenträgerüberlassung (Z3)'],
      ['AUDIT_DOSSIER', 'Prüfdossier'],
    ] as const) {
      await lead.goto(`${base}/jahresabschluss`);
      const exporte = lead.getByRole('region', { name: 'Exporte' });
      await exporte.getByRole('combobox', { name: /^Export/ }).selectOption(art);
      await expect(exporte.getByRole('button', { name: 'Export anfordern' })).toBeDisabled();
      await exporte
        .getByRole('combobox', { name: /^Betrieb/ })
        .selectOption({ label: 'Alle Betriebe' });
      await exporte.getByLabel('Von').fill(`${today.year}-01-01`);
      await exporte.getByLabel('Bis').fill(today.iso);
      await exporte.getByRole('button', { name: 'Export anfordern' }).click();
      await confirmStepUp(lead);
      await expect(lead.getByText(`${bezeichnung} beauftragt`, { exact: false })).toBeVisible();
      await expect(async () => {
        await lead.reload();
        const zeile = lead.getByRole('row').filter({ hasText: bezeichnung });
        await expect(zeile).toContainText('Alle Betriebe', { timeout: 2_000 });
        await expect(zeile).toContainText('Fertig', { timeout: 2_000 });
      }).toPass({ timeout: 90_000 });
    }
    await snapshot(lead, testInfo, '9-exporte-alle-betriebe');
    await lead.context().close();
  });
});
