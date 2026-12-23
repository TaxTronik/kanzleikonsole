// Fachkatalog: FIBU-AKTEUR-001, FIBU-POST-FOUREYES-001, FIBU-POST-STEPUP-001,
// FIBU-POST-BALANCE-001, FIBU-POST-IMMUTABLE-001, FIBU-EUER-001,
// FIBU-EXPORT-DATEV-001.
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
});
