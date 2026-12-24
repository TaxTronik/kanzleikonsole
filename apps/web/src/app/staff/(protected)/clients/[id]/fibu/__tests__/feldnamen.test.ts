// Fachkatalog: FIBU-DIENST-001 (ungeprüfter Entwurf)
// FP-G2-N04: Fehlermeldungen nennen das Feld, wie es in der Maske heißt, nie den
// englischen Namen aus dem Vertrag. Die Tabelle ist vollständig: Jedes Feld, das
// eine Action dieses Bereichs an fibu sendet, hat eine Beschriftung oder steht als
// technische Angabe ohne Eingabefeld in `OHNE_EINGABEFELD`.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ENDPUNKTE, type Endpunkt } from '@taxtronik/fibu-contract';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { FELDNAMEN, feldname, OHNE_EINGABEFELD } from '../_components/feldnamen';
import { actionErrorText } from '../_components/use-fibu-action';

vi.mock('@/components/step-up-dialog', () => ({ withStepUp: vi.fn() }));

const AKTIONEN = path.resolve(import.meta.dirname, '../_aktionen');

/** Alle Feldnamen eines JSON-Schemas, auch in Listen und Varianten. */
function feldnamenIn(knoten: unknown, gefunden: Set<string>): void {
  if (typeof knoten !== 'object' || knoten === null) return;
  const { properties } = knoten as { properties?: Record<string, unknown> };
  for (const name of Object.keys(properties ?? {})) gefunden.add(name);
  for (const wert of Object.values(knoten)) feldnamenIn(wert, gefunden);
}

function gesendeteFelder(): string[] {
  const gefunden = new Set<string>();
  for (const datei of readdirSync(AKTIONEN)) {
    const quelle = readFileSync(path.join(AKTIONEN, datei), 'utf8');
    for (const [, name] of quelle.matchAll(/ENDPUNKTE\.(\w+)/g)) {
      const endpunkt = (ENDPUNKTE as Readonly<Record<string, Endpunkt>>)[name!];
      if (!endpunkt?.bodySchema) continue;
      feldnamenIn(
        z.toJSONSchema(endpunkt.bodySchema, { io: 'input', unrepresentable: 'any' }),
        gefunden,
      );
    }
  }
  return [...gefunden].sort();
}

describe('FP-G2-N04: Beschriftung der Vertragsfelder', () => {
  it('kennt jedes Feld, das der Bereich an fibu sendet', () => {
    const felder = gesendeteFelder();
    expect(felder).toEqual(expect.arrayContaining(['grossAmount', 'periodFrom', 'baseUrl']));
    expect(
      felder.filter((feld) => !Object.hasOwn(FELDNAMEN, feld) && !OHNE_EINGABEFELD.has(feld)),
    ).toEqual([]);
  });

  it.each([
    ['reference', 'Belegnummer'],
    ['body.postingDate', 'Buchungsdatum'],
    ['body.components.1.grossAmount', 'Komponente 2, Betrag brutto'],
    ['body.lines.0.taxRuleCode', 'Zeile 1, Steuerregel'],
    ['components', 'Komponenten'],
    ['businessUnit.fiscalYearStartMonth', 'Beginn des Wirtschaftsjahres'],
    ['body.invoiceFields.customerVatId', 'USt-IdNr. des Kunden'],
    ['body.euerRecognition.nonCashKind', 'Art des Vorgangs'],
    ['body.euerRecognition.recognizedOn', 'Tag der Entnahme oder Zahlung'],
    ['body.euerRecognition.valuationEvidence', 'Nachweis der Bewertung'],
  ])('%s heißt „%s“', (pfad, name) => {
    expect(feldname(pfad)).toBe(name);
  });

  it.each(['_form', 'expectedVersion', 'body.workItemId', 'irgendwas', 'constructor'])(
    '%s bleibt ohne Namen',
    (pfad) => {
      expect(feldname(pfad)).toBeNull();
    },
  );
});

describe('FP-G2-N04: Fehlertext einer Aktion', () => {
  it('nennt die Beschriftung und lässt unbekannte Felder ohne Namen', () => {
    const text = actionErrorText({
      ok: false,
      error: 'Bitte prüfen Sie die markierten Angaben.',
      fieldErrors: {
        reference: ['Bitte geben Sie eine Belegnummer an.'],
        'body.components.0.grossAmount': ['Der Betrag muss größer als null sein.'],
        neuesFeld: ['Bitte prüfen Sie diese Angabe.'],
      },
    });
    expect(text).toBe(
      [
        'Bitte prüfen Sie diese Angaben:',
        'Belegnummer: Bitte geben Sie eine Belegnummer an.',
        'Komponente 1, Betrag brutto: Der Betrag muss größer als null sein.',
        'Bitte prüfen Sie diese Angabe.',
      ].join('\n'),
    );
  });

  it('wiederholt den einzigen Grund nicht', () => {
    expect(
      actionErrorText({
        ok: false,
        error: 'Das Datum ist ungültig.',
        fieldErrors: { documentDate: ['Das Datum ist ungültig.'] },
      }),
    ).toBe('Belegdatum: Das Datum ist ungültig.');
  });

  it('lässt eine Meldung ohne Felder unverändert', () => {
    expect(actionErrorText({ ok: false, error: 'Der Zeitraum ist gesperrt.' })).toBe(
      'Der Zeitraum ist gesperrt.',
    );
    expect(actionErrorText({ ok: false })).toBe('Die Aktion ist fehlgeschlagen.');
  });
});
