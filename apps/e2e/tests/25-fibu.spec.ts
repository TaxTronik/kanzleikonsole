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
//      erneute Anmeldung FIBU_BATCH_POST), storniert (FIBU_REVERSAL) und
//      fordert EÜR und DATEV-Buchungsstapel an (FIBU_EXPORT).
//   3. Neubuchung im Korrekturstapel: Zeilen des Originals übernehmen, Steuerregel
//      je Zeile wählen; ein Storno mit Neubuchung lässt sich nicht löschen, ein
//      leerer Entwurf schon. Eine Seite hinter dem Ende zeigt die letzte (FIBU-DIENST-001).
//   4. Inhaber erfassen, Privatentnahme buchen (einzige Person vorgewählt), beim Kauf
//      eines Anlageguts aus der Buchungsmaske anlegen, AfA buchen, Abgang erfassen
//      und widerrufen (FIBU-DIENST-001).
// Quelldaten und Belegzuordnung des Modulstands entfallen: Quellimport und
// Belege laufen in F6 über fibu-Aufträge und den Konsole-Worker, der im Job
// e2e-paranoid nicht läuft (Prüfbericht docs/reviews/2026-12-17-fibu-oberflaeche.md).
// Mandanten kommen aus dem Dev-Seed (packages/db/seeds/fibu-e2e.ts): fibu
// kennt nur zugelassene Mandanten, und eine GwG-Freigabe entsteht nicht per
// SQL. Die Einrichtung prüft deshalb nur ein frischer Seed; das Buchen nutzt
// je Lauf einen freien Monat.
import { expect, test } from '@playwright/test';
import { ADMIN_EMAIL } from './helpers/auth';
import {
  BOOKER_EMAIL,
  BOOKER_NAME,
  FIXTURE_CLIENTS,
  SETUP_MESSAGE,
  berlinToday,
  confirmStepUp,
  ensureLedger,
  fixtureClientId,
  freeMonth,
  loginAs,
  setupLedger,
  snapshot,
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
    await booker.context().close();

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

    // Storno (erneute Anmeldung); die Gegenbuchung entsteht im Korrekturstapel.
    await lead
      .getByRole('region', { name: 'Journal des Stapels' })
      .getByRole('button', { name: 'Stornieren …' })
      .click();
    const reversal = lead.getByRole('dialog').filter({ hasText: 'Buchung stornieren' });
    await reversal.getByLabel('Begründung').fill('Falsches Erlöskonto, Neubuchung folgt');
    await reversal.getByRole('button', { name: /Stornieren \(erneute Anmeldung\)/ }).click();
    await confirmStepUp(lead);
    await expect(
      reversal.getByText(
        /^Storno erstellt\. Die Gegenbuchung liegt in einem eigenen Korrekturstapel/,
      ),
    ).toBeVisible();
    await reversal.getByRole('link', { name: 'Korrekturstapel öffnen' }).click();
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
    const clientId = fixtureClientId('buchung');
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

    // Mit Buchungen lässt sich das Anlagegut nicht löschen; der Grund steht im Dialog.
    await form.getByRole('button', { name: 'Löschen', exact: true }).click();
    const removal = form.getByRole('dialog').filter({ hasText: 'Anlagegut löschen' });
    await removal.getByLabel('Begründung').fill('Doppelt erfasst');
    await removal.getByRole('button', { name: 'Anlagegut löschen' }).click();
    await expect(removal.getByRole('alert')).toContainText('Buchungen nennen das Anlagegut.');
    await lead.context().close();
  });
});
