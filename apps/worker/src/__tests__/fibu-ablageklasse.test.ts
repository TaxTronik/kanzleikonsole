// fibu-Anbindung F5: Zuordnung Ablageklasse → Dokumentart der Konsole
// (fibu/ablageklasse.ts, Klassen aus dem vendorten Vertrag).
// Fachkatalog: FIBU-NACHWEIS-001
//
// Belegt: genau die 14 Klassen des Vertrags (ABHOLUNG_KLASSEN, fibu ab
// d98538b; dieselbe Liste wie in der Koordination vom 2026-12-16), je Klasse
// Stufe GOBD über eine GoBD-Klassifikation mit derselben Frist wie die Konsole
// für diese Klassifikation, Quellstelle im Quellstand 76ca3380, Sichtbarkeit
// im Portal nur für eigene Belege aus taxone; eine fehlende oder unbekannte
// Klasse ergibt `null` (abweisen), auch BILLBEE_BELEG und Prototyp-Schlüssel;
// keine Zuordnung über Dateiname oder MIME-Typ.
import { ABHOLUNG_KLASSEN, AbholungKlasseSchema } from '@taxtronik/fibu-contract';
import { classificationToTier, gobdRetentionYears } from '@taxtronik/storage';
import { describe, expect, it } from 'vitest';
import { ABLAGE_JE_KLASSE, ABLAGEKLASSEN, ablageklasseVon } from '../fibu/ablageklasse';
import type { AbholDatei } from '../fibu/dienst';

const DATEI = {
  id: 'e4000000-0000-4000-8000-000000000001',
  art: 'DATEI',
  mandantId: 'a1000000-0000-4000-8000-000000004711',
  erzeugtAm: '2026-12-16T10:00:00.000Z',
  quelle: 'RECHNUNG_PDF',
  klasse: 'RECHNUNG_AUSGANG',
  dateiname: 'Rechnung 2026-0001.pdf',
  mime: 'application/pdf',
  bytes: 10,
  sha256: 'a'.repeat(64),
  bezug: { art: 'BELEG', id: 'f5000000-0000-4000-8000-000000000001' },
} as const satisfies AbholDatei;

/** Klasse am Typ des Vertrags vorbei (zweite Schranke zur Laufzeit). */
const mit = (wert: unknown) => ({ ...DATEI, klasse: wert }) as unknown as AbholDatei;

describe('Ablageklasse → Dokumentart (Klassen aus dem Vertrag)', () => {
  it('genau die 14 Klassen des Vertrags, jede mit Eintrag in der Tabelle', () => {
    expect(ABLAGEKLASSEN).toBe(ABHOLUNG_KLASSEN);
    expect([...ABHOLUNG_KLASSEN].sort()).toEqual(
      [
        'RECHNUNG_AUSGANG',
        'RECHNUNG_STORNO',
        'ANGEBOT',
        'FAHRTABRECHNUNG',
        'E_RECHNUNG_XML',
        'XRECHNUNG',
        'EXPORT_GOBD',
        'EXPORT_DATEV',
        'PRUEFDOSSIER',
        'PRUEFMANIFEST',
        'SHOP_ROHSEITE',
        'SHOP_SPERRSEITE',
        'SHOP_TAGESDIGEST',
        'SHOP_BELEG',
      ].sort(),
    );
    expect(Object.keys(ABLAGE_JE_KLASSE).sort()).toEqual([...ABHOLUNG_KLASSEN].sort());
    // Ohne Klasse ist eine Datei nach dem Vertrag ungültig (Pflichtfeld).
    expect(AbholungKlasseSchema.safeParse(undefined).success).toBe(false);
  });

  it('je Klasse Stufe GOBD, Frist der Konsole für die Klassifikation, Quellstelle', () => {
    for (const [klasse, ablage] of Object.entries(ABLAGE_JE_KLASSE)) {
      expect(classificationToTier(ablage.classification), klasse).toBe('GOBD');
      expect(ablage.retentionYears, klasse).toBe(gobdRetentionYears(ablage.classification));
      expect(ablage.quelle, klasse).toMatch(/^[TEPS]: \S/);
    }
  });

  it('Tabelle wie im Quellstand 76ca3380', () => {
    const tabelle = Object.fromEntries(
      Object.entries(ABLAGE_JE_KLASSE).map(([k, a]) => [
        k,
        `${a.classification}/${a.retentionYears}`,
      ]),
    );
    expect(tabelle).toEqual({
      // taxone store/files.ts classOf: Rechnung, Storno, Fahrtkosten GOBD_INVOICE, Angebot GOBD_CONTRACT
      RECHNUNG_AUSGANG: 'GOBD_INVOICE/8',
      RECHNUNG_STORNO: 'GOBD_INVOICE/8',
      ANGEBOT: 'GOBD_CONTRACT/6',
      FAHRTABRECHNUNG: 'GOBD_INVOICE/8',
      // putFile: XML und XRechnung erben die Klasse des Belegs (Rechnung bzw. Storno)
      E_RECHNUNG_XML: 'GOBD_INVOICE/8',
      XRECHNUNG: 'GOBD_INVOICE/8',
      // fibu/storage.ts FIBU_ARTIFACT_RETENTION_YEARS = 10, fibu-audits.ts zehn Jahre
      EXPORT_GOBD: 'GOBD_TAX/10',
      EXPORT_DATEV: 'GOBD_TAX/10',
      PRUEFDOSSIER: 'GOBD_TAX/10',
      PRUEFMANIFEST: 'GOBD_TAX/10',
      // shop-feed/adapter.ts RAW_RETENTION_YEARS = 10, DOCUMENT_RETENTION_YEARS = 8
      SHOP_ROHSEITE: 'GOBD_TAX/10',
      SHOP_SPERRSEITE: 'GOBD_TAX/10',
      SHOP_TAGESDIGEST: 'GOBD_TAX/10',
      SHOP_BELEG: 'GOBD_INVOICE/8',
    });
    const imPortal = Object.entries(ABLAGE_JE_KLASSE)
      .filter(([, a]) => a.imPortal)
      .map(([k]) => k)
      .sort();
    // taxone store/files.ts: eigene Belege der Mandantin im Portal sichtbar.
    expect(imPortal).toEqual([
      'ANGEBOT',
      'E_RECHNUNG_XML',
      'FAHRTABRECHNUNG',
      'RECHNUNG_AUSGANG',
      'RECHNUNG_STORNO',
      'XRECHNUNG',
    ]);
  });

  it('liest eine bekannte Klasse', () => {
    for (const klasse of ABHOLUNG_KLASSEN) expect(ablageklasseVon(mit(klasse))).toBe(klasse);
  });

  it('weist eine fehlende oder unbekannte Klasse ab (null), ohne zu raten', () => {
    expect(ablageklasseVon(mit(undefined))).toBeNull();
    for (const wert of [
      'BILLBEE_BELEG',
      'rechnung_ausgang',
      'RECHNUNG',
      '',
      null,
      42,
      ['RECHNUNG_AUSGANG'],
      'toString',
      '__proto__',
      'constructor',
    ]) {
      expect(ablageklasseVon(mit(wert)), String(wert)).toBeNull();
    }
    // Keine Ableitung aus Dateiname, MIME-Typ oder Quelle.
    expect(
      ablageklasseVon({
        ...mit(undefined),
        dateiname: 'XRECHNUNG.xml',
        mime: 'application/xml',
      } as AbholDatei),
    ).toBeNull();
  });
});
