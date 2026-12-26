// Fachkatalog: RISK-EXTERNAL-ANONYMIZATION-001
import { describe, it, expect } from 'vitest';
import { createAnonymizer, deanonymize } from '../anonymize';

/** Ein einzelner Text; der Vorgang nutzt je Anfrage einen Anonymisierer für alle Felder. */
const anonymize = (text: string, input: Parameters<typeof createAnonymizer>[0]) =>
  createAnonymizer(input)(text);

// Rein synthetische Daten — keine Echtdaten (siehe Memory-Vorgabe).
const client = {
  name: 'Mustermann Holding GmbH',
  datevNo: '548211',
  vatId: 'DE123456789',
  street: 'Beispielweg 5',
  postalCode: '80331',
  city: 'München',
};
const contacts = [
  { fullName: 'Erika Beispiel', email: 'erika@example.test', phone: '+49 89 1234567' },
];

const sachverhalt =
  'Die Mustermann Holding GmbH (USt-ID DE123456789, DATEV 548211) in München wird von ' +
  'Erika Beispiel (erika@example.test) geführt. Die T-GmbH zahlte 50.000 € an einen Investor. ' +
  'Zum 1.4.2026 wechselt die Geschäftsführung.';

describe('anonymize (§ 203)', () => {
  it('RISK-EXTERNAL-ANONYMIZATION-001: ersetzt Originale mit Platzhaltertext nur einmal', () => {
    const mapping = { '[PERSON_1]': 'Person [ORT]', '[ORT]': 'München' };
    expect(deanonymize('[PERSON_1] wohnt in [ORT].', mapping)).toBe(
      'Person [ORT] wohnt in München.',
    );
  });
  const r = anonymize(sachverhalt, { client, contacts });

  it('entfernt ALLE bekannten Mandanten-/Kontakt-Klartextdaten', () => {
    for (const secret of [
      'Mustermann Holding GmbH',
      'Erika Beispiel',
      'erika@example.test',
      'DE123456789',
      '548211',
      'München',
    ]) {
      expect(r.text).not.toContain(secret);
    }
  });

  it('setzt deterministische Platzhalter', () => {
    expect(r.text).toContain('[MANDANT]');
    expect(r.text).toContain('[PERSON_1]');
    expect(r.text).toContain('[USTID]');
    expect(r.text).toContain('[DATEV_NR]');
    expect(r.text).toContain('[ORT]');
  });

  it('greift heuristisch bei Bindestrich-Firma, Betrag und Datum', () => {
    expect(r.text).toMatch(/\[FIRMA_\d+\]/); // T-GmbH
    expect(r.text).toMatch(/\[BETRAG_\d+\]/); // 50.000 €
    expect(r.text).toMatch(/\[DATUM_\d+\]/); // 1.4.2026
    expect(r.heuristicHits.length).toBeGreaterThan(0);
  });

  it('mapping verlässt nie das Original und stellt es per deanonymize wieder her', () => {
    // Round-trip: aus dem anonymisierten Text wird wieder das Original.
    const restored = deanonymize(r.text, r.mapping);
    expect(restored).toContain('Mustermann Holding GmbH');
    expect(restored).toContain('Erika Beispiel');
    expect(restored).toContain('DE123456789');
    expect(restored).toContain('T-GmbH');
    expect(restored).toContain('50.000 €');
  });

  it('schwärzt E-Mails Dritter heuristisch (eigener [EMAIL_n], kollidiert nicht mit Kontakt-Mail)', () => {
    const sv =
      'Rückfrage an Erika Beispiel (erika@example.test); CC ging an die Gegenseite ' +
      'kanzlei@gegner.example und an buchhaltung@lieferant.example.';
    const res = anonymize(sv, { client, contacts });
    // Kontakt-Mail deterministisch (= [EMAIL_1]), Dritt-Mails heuristisch danach.
    expect(res.text).toContain('[EMAIL_1]');
    expect(res.text).not.toContain('kanzlei@gegner.example');
    expect(res.text).not.toContain('buchhaltung@lieferant.example');
    // Dritt-Mails sind als unsichere Treffer markiert (Vorschau hebt sie hervor).
    expect(res.heuristicHits.some((h) => /^\[EMAIL_\d+\]$/.test(h))).toBe(true);
    // Round-Trip stellt ALLE drei Mails wieder her (kein Platzhalter-Clash).
    const restored = deanonymize(res.text, res.mapping);
    expect(restored).toContain('erika@example.test');
    expect(restored).toContain('kanzlei@gegner.example');
    expect(restored).toContain('buchhaltung@lieferant.example');
  });

  it('leerer/irrelevanter Text bleibt unverändert', () => {
    const empty = anonymize('Allgemeine Rechtsfrage zu § 8c KStG.', { client, contacts });
    expect(empty.text).toBe('Allgemeine Rechtsfrage zu § 8c KStG.');
    expect(empty.heuristicHits).toEqual([]);
  });

  it('ersetzt kurze Orte/Nummern nur als ganzes Token (keine Teilstück-Treffer)', () => {
    // Kurzer Ortsname „Au" darf „auch"/„Hofladen" NICHT zerschießen; die Zahl
    // „548211" nicht innerhalb einer längeren Zahl matchen.
    const shortClient = { name: 'X', datevNo: '548211', city: 'Au' };
    const r = anonymize('In Au gibt es auch einen Hofladen; Beleg 5482110000 sowie 548211.', {
      client: shortClient,
      contacts: [],
    });
    expect(r.text).toContain('[ORT] gibt es auch einen Hofladen'); // „Au“ ersetzt, „auch“ intakt
    expect(r.text).toContain('Beleg 5482110000'); // längere Zahl NICHT angefasst
    expect(r.text).toContain('[DATEV_NR].'); // freistehende 548211 ersetzt
  });
});

describe('RISK-EXTERNAL-ANONYMIZATION-001: gängige Schreibweisen bekannter Daten', () => {
  const bekannt = {
    client: {
      name: 'Beispiel Handels GmbH & Co. KG',
      vatId: 'DE123456789',
      street: 'Musterstraße 5',
      city: 'München',
      taxNumbers: [['5133081508159', '133/8150/8159']],
    },
    contacts: [
      { fullName: 'Dr. Anna Müster', email: 'anna@example.test', phone: '+49 211 123456' },
    ],
  };
  const GESCHUETZT = String.fromCharCode(0xa0);
  const TRENNSTRICH = String.fromCharCode(0xad);

  it.each([
    ['Titel', 'Dr. Anna Müster ist Gesellschafterin.', /Anna|Müster/],
    ['ohne Titel', 'Anna Müster ist Gesellschafterin.', /Anna|Müster/],
    ['Genitiv', 'Anna Müsters Einkünfte', /Anna|Müster/],
    ['Genitiv mit Apostroph', "Anna Müster's Einkünfte", /Anna|Müster/],
    ['Nachname', 'Frau Müster zahlte bar.', /Müster/],
    ['Nachname im Genitiv', 'Müsters Konto', /Müster/],
    ['Ableitung', 'das Müstersche Grundstück', /Müster/],
    ['Vorname', 'Anna hat das Haus geerbt.', /Anna/],
    ['Nachname, Vorname', 'Müster, Anna', /Anna|Müster/],
    ['Großschreibung', 'MÜSTER, ANNA', /ANNA|MÜSTER/],
    ['Umschrift', 'Anna Muester', /Anna|Muester/],
    ['zerlegte Zeichen', 'Anna Müster'.normalize('NFD'), /Anna|M.{1,2}ster/],
    ['geschütztes Leerzeichen', `Anna${GESCHUETZT}Müster`, /Anna|Müster/],
    ['Zeilenumbruch', 'Anna\nMüster', /Anna|Müster/],
    ['weiches Trennzeichen', `Anna Müs${TRENNSTRICH}ter`, /Anna|ter/],
    ['Mandant im Genitiv', 'Bilanz der Beispiel Handels GmbH & Co. KGs', /Beispiel/],
    ['Mandant ohne Rechtsform', 'Die Beispiel Handels lieferte.', /Beispiel/],
    ['Ort im Genitiv', 'im Norden Münchens', /München/],
    ['Straße abgekürzt', 'Musterstr. 5', /Muster/],
    ['USt-ID gruppiert', 'DE 123 456 789', /123|789/],
    ['Steuernummer im Länderformat', '133/8150/8159', /\d{3}/],
    ['Steuernummer mit Leerzeichen', '133 8150 8159', /\d{3}/],
    ['Steuernummer im Bundesformat', '5133081508159', /\d{3}/],
    ['Telefon national', '0211/123456', /\d{3}/],
    ['Telefon mit Klammer', '(0211) 12 34 56', /\d{2}/],
    ['Telefon international', '0049 (0)211 123456', /\d{2}/],
    ['Telefon mit Gedankenstrich', '0211 – 123456', /\d{3}/],
    ['Steuernummer mit Leerraum um die Striche', '133 / 8150 / 8159', /\d{3}/],
    ['Silbentrennung', 'Anna Müs-\nter', /Anna|Müs|ter/],
  ])('%s: %s', (_name, text, klartext) => {
    const { text: ergebnis } = anonymize(text, bekannt);
    expect(ergebnis).not.toMatch(klartext);
    expect(ergebnis).toMatch(/\[[A-Z]/);
  });

  it.each([
    ['Steuernummer 3/4/4', '123/4567/8901'],
    ['Steuernummer 2/3/5', '12/345/67890'],
    ['Steuernummer ungruppiert', 'Steuernummer: 1234567890'],
    ['Steuernummer mit Leerzeichen', 'St.-Nr. 013 815 08153'],
    ['Steuernummer 13-stellig', '2893081508152'],
    ['Steuer-Identifikationsnummer', '12345678901'],
    ['Steuer-Identifikationsnummer gruppiert', '12 345 678 901'],
    ['fremde USt-ID', 'DE 987 654 321'],
    ['Betrag ohne Tausenderpunkt', '1500 €'],
    ['Betrag ohne Tausenderpunkt, EUR', '250000 EUR'],
    ['Betrag mit Nachkommastellen', '12500,50 €'],
    ['Betrag mit Tausenderpunkt', '1.500,00 €'],
    ['vorangestellte Währung', 'EUR 1.500,00'],
    ['Millionenbetrag', '1,5 Mio. €'],
    ['Tausend Euro', '250 T€'],
    ['Tausend Euro vorangestellt', 'TEUR 250'],
    ['Telefon', '+49 30 9876543'],
    ['Telefon mobil', '0171-9876543'],
    ['Datum numerisch', '01.04.2026'],
    ['Datum ISO', '2026-04-01'],
    ['Datum mit Kurzmonat', '1. Sept. 2026'],
    ['IBAN gruppiert', 'DE89 3704 0044 0532 0130 00'],
    ['IBAN klein geschrieben', 'de89370400440532013000'],
    ['IBAN mit Bindestrichen', 'DE89-3704-0044-0532-0130-00'],
    ['IBAN mit Buchstaben', 'FR14 2004 1010 0505 0001 3M02 606'],
    ['Steuernummer mit abgesetzter Prüfziffer', '22/815/0815/4'],
    ['Steuernummer 5/5', '93815/08152'],
    ['Steuernummer mit Leerzeichen ohne Bezeichnung', '75 815 08152'],
    ['Telefon mit Gedankenstrich', '0221–123456'],
    ['Telefon international mit Gedankenstrich', '+49 30 – 987 6543'],
    ['Betrag mit ungleicher Gruppierung', '1.2500,50 €'],
    ['Betrag mit drei Nachkommastellen', '12.345,678 €'],
    ['Betrag mit Apostroph', '1’500 €'],
    ['Betrag mit Strich für Cent', '1500.- €'],
    ['Betrag, EURO', '1500 EURO'],
    ['Betrag, eur', '1500 eur'],
    ['Tausend Euro als k', '250k €'],
    ['Betragsspanne', '1500-2000 €'],
    ['Betragsspanne mit Gedankenstrich', '1500 – 2000 €'],
    ['Betragsspanne in Worten', '1500 bis 2000 €'],
    ['Betragsspanne mit „zwischen“', 'zwischen 1500 und 2000 €'],
    ['Betragsspanne, vorangestellte Währung', 'EUR 1500-2000'],
    ['Millionen ohne Währung', '15,5 Mio.'],
    ['fremde Währung', '1500 CHF'],
    ['fremdes Währungszeichen', '$1500'],
    ['Datum ohne Punkt', '12 April 2026'],
    ['Datum mit Schrägstrichen', '01/04/2026'],
    ['Datum mit Bindestrichen', '01-04-2026'],
    ['Datum, Jahr zuerst', '2026/04/01'],
    ['Datum in Großbuchstaben', '12. APRIL 2026'],
    ['Handelsregisternummer', 'HRB 98765'],
    ['österreichische USt-ID', 'ATU12345678'],
    ['Telefon ohne Vorwahl mit Bezeichnung', 'Tel. 9876543'],
    ['Telefon ohne Vorwahl, gruppiert', 'mobil: 987 65 43'],
    ['Faxnummer mit Bezeichnung', 'Fax-Nr. 98765-43'],
    ['Telefonnummer mit abgesetztem „Nr.“', 'Telefon Nr. 98765'],
    ['IBAN klein geschrieben mit Buchstaben', 'gb29nwbk60161331926819'],
    ['Identifikationsnummer mit Punkten', 'IdNr. 12.345.678.901'],
    ['Steuer-ID mit Bindestrichen', 'Steuer-ID: 12-345-678-901'],
  ])('Muster %s: %s', (_name, text) => {
    const satz = `Angabe: ${text}, siehe Akte.`;
    const { text: ergebnis, mapping, heuristicHits } = anonymize(satz, bekannt);
    expect(ergebnis.replace(/\[[A-Z]+_\d\]/g, '')).not.toMatch(/\d/);
    expect(ergebnis).toMatch(/^Angabe: .*\[[A-Z]+_\d\], siehe Akte\.$/);
    expect(heuristicHits).toHaveLength(1);
    expect(deanonymize(ergebnis, mapping)).toBe(satz);
  });

  it.each([
    'Allgemeine Rechtsfrage zu § 8c KStG und §§ 146, 147 AO.',
    '§ 4 Abs. 5 Satz 1 Nr. 2 EStG, R 8.5 KStR, Rn. 12',
    'BFH XI R 2/19, FG Köln 2 K 1234/05, BStBl I 2010, 1234',
    'Beleg 5482110000 vom 15. Mai, 20 % von 10.000 Stück im Jahr 2026',
    'Die Mühlen mahlen, die Annahme bleibt, ein Mustermeister kommt.',
    'Az. IX R 12345/21, EuGH C-123/19, § 15 und § 16, Seiten 12-15, 2025/2026',
    'Hotel 98765, per Fax 2026 gesendet, Mobilien im Wert von 98765 Stück',
  ])('lässt Normen, Fundstellen und Belegnummern stehen: %s', (text) => {
    expect(anonymize(text, bekannt)).toMatchObject({ text, heuristicHits: [], mapping: {} });
  });

  it('stellt Namensteile in ihrer Schreibweise wieder her und hebt sie zur Prüfung hervor', () => {
    const satz = 'Anna Müsters Bruder nennt Frau Müster, Anna und die Beispiel Handels.';
    const { text, mapping, heuristicHits } = anonymize(satz, bekannt);
    expect(text).toBe(
      '[PERSON_1]s Bruder nennt Frau [PERSON_1_NACHNAME], [PERSON_1_VORNAME] und die [MANDANT_KURZ].',
    );
    expect(heuristicHits.sort()).toEqual([
      '[MANDANT_KURZ]',
      '[PERSON_1_NACHNAME]',
      '[PERSON_1_VORNAME]',
    ]);
    // Der vollständige Name kommt in der gepflegten Schreibweise zurück.
    expect(deanonymize(text, mapping)).toBe(satz.replace('Anna Müsters', 'Dr. Anna Müsters'));
  });

  it('ordnet einen gemeinsamen Nachnamen keiner einzelnen Person zu', () => {
    const eheleute = {
      client: { name: 'Müster, Anna', kind: 'NATPERS' as const },
      contacts: [{ fullName: 'Max Müster' }],
    };
    const { text, mapping } = anonymize('Anna Müster, Max Müster und Herr Müster', eheleute);
    expect(text).toBe('[MANDANT], [PERSON_1] und Herr [NAME_1]');
    expect(mapping['[NAME_1]']).toBe('Müster');
  });

  it('nimmt aus Funktionsbezeichnungen keine Namensteile', () => {
    const text = 'Mängel der Buchhaltung im Vertrieb';
    const contacts = [{ fullName: 'Team Buchhaltung' }, { fullName: 'Vertrieb Nord GmbH' }];
    expect(anonymize(text, { client: { name: 'X' }, contacts }).text).toBe(text);
  });

  it.each([
    [
      'Anna und Max Müster',
      'Anna und Max Müster zahlten; Max und Anna trennten sich.',
      '[MANDANT] zahlten; [NAME_1] und [MANDANT_VORNAME] trennten sich.',
    ],
    [
      'Eheleute Anna & Max Müster',
      'Die Eheleute Anna und Max Müster zahlten.',
      'Die Eheleute [MANDANT_VORNAME] und [NAME_1] [MANDANT_NACHNAME] zahlten.',
    ],
    [
      'Anna Müster e.K.',
      'Anna Müster e. K. und Frau Müster',
      '[MANDANT] e. K. und Frau [MANDANT_NACHNAME]',
    ],
    ['Anna Müster eK', 'Anna Müster und Frau Müster', '[MANDANT] und Frau [MANDANT_NACHNAME]'],
    [
      'Anna Müster (Geschäftsführerin)',
      'Frau Müster ist Geschäftsführerin.',
      'Frau [MANDANT_NACHNAME] ist Geschäftsführerin.',
    ],
    [
      'Prof. Dr. Anna Maria von der Müster, MBA',
      'Anna Maria von der Müster und Maria',
      '[MANDANT] und [NAME_2]',
    ],
  ])('erkennt die Namen in „%s“', (name, text, erwartet) => {
    const input = { client: { name, kind: 'NATPERS' as const }, contacts: [] };
    expect(anonymize(text, input).text).toBe(erwartet);
  });

  it.each([
    ['Miete ....1.500 €', 'Miete ....[BETRAG_1]'],
    ['nach § 8 und 2.000 € Freibetrag', 'nach § 8 und [BETRAG_1] Freibetrag'],
  ])('ersetzt nur den Betrag: %s', (text, erwartet) => {
    expect(anonymize(text, bekannt).text).toBe(erwartet);
  });

  it.each(['MUSTER GMBH', 'Muster e.K.', 'Muster Ltd.', 'Muster Treuhand PartG mbB'])(
    'erkennt die fremde Firma %s',
    (firma) => {
      expect(anonymize(`gegen ${firma}`, bekannt).text).toBe('gegen [FIRMA_1]');
    },
  );

  it('braucht für lange Wortketten keine quadratische Laufzeit', () => {
    const beginn = performance.now();
    for (const kette of ['Aa-', 'A.', '1.', '1.500.']) anonymize(kette.repeat(20_000), bekannt);
    expect(performance.now() - beginn).toBeLessThan(5_000);
  });

  it.each(['max@müster.example', 'Max.Müster@firma.example'])('ersetzt die Adresse %s', (mail) => {
    expect(anonymize(`Mail: ${mail}.`, { client: { name: 'X' }, contacts: [] }).text).toBe(
      'Mail: [EMAIL_1].',
    );
  });

  it.each([
    [
      'Doppelname einzeln',
      'Eva Muster-Beispiel',
      'Frau Beispiel und Herr Muster',
      /Beispiel|Muster/,
    ],
    [
      'Doppelname im Umbruch',
      'Eva Muster-Beispiel',
      'Eva Muster-\nBeispiel',
      /Eva|Beispiel|Muster/,
    ],
    ['Umlaut statt Umschrift', 'Eva Muester', 'Eva Müster und Frau Müster', /Eva|Müster/],
    ['nur Anrede und Nachname', 'Herr Muster', 'Frau Muster und Herrn Muster', /Muster/],
    ['kurzer Nachname nach Anrede', 'Eva Xu', 'Frau Xu zahlte.', /Xu/],
  ])('erkennt %s', (_name, fullName, text, klartext) => {
    const input = { client: { name: 'X' }, contacts: [{ fullName }] };
    expect(anonymize(text, input).text).not.toMatch(klartext);
  });

  it.each([
    'Beispiel Handels UG (haftungsbeschränkt)',
    'Beispiel Handels PartG mbB',
    'Beispiel Handels eG',
    'Beispiel Handels e.V.',
    'Beispiel Handels GmbH i.L.',
    'Beispiel Handels Gesellschaft mbH',
  ])('kennt den Firmennamen ohne Rechtsform: %s', (name) => {
    const input = { client: { name }, contacts: [] };
    expect(anonymize(`Die ${name} und die Beispiel Handels.`, input).text).toBe(
      'Die [MANDANT] und die [MANDANT_KURZ].',
    );
  });

  it('ersetzt die gepflegte Registernummer', () => {
    const client = { name: 'X', registerNumbers: ['HRB 98765'] };
    expect(anonymize('eingetragen unter HRB98765', { client, contacts: [] })).toMatchObject({
      text: 'eingetragen unter [REGISTER_1]',
      heuristicHits: [],
    });
  });

  it('ersetzt den Straßennamen auch ohne Hausnummer', () => {
    expect(anonymize('Das Haus in der Musterstr. ist vermietet.', bekannt)).toMatchObject({
      text: 'Das Haus in der [STRASSE_KURZ] ist vermietet.',
      heuristicHits: ['[STRASSE_KURZ]'],
    });
  });

  // Gerade, typografisch, Buchstaben-Apostroph, Strich, Akzent und Gravis.
  const APOSTROPHE = [0x27, 0x2018, 0x2019, 0x02bc, 0x2032, 0xb4, 0x60].map((code) =>
    String.fromCharCode(code),
  );

  it.each(APOSTROPHE.flatMap((gepflegt) => APOSTROPHE.map((text) => [gepflegt, text] as const)))(
    'gleicht Namen mit Apostroph ab: Stammdaten %s, Text %s',
    (gepflegt, imText) => {
      const input = {
        client: { name: `McDonald${gepflegt}s Muster GmbH` },
        contacts: [{ fullName: `Sean O${gepflegt}Brien` }],
      };
      const satz =
        `Sean O${imText}Brien, Herr O${imText}Brien und Sean${imText}s Haus; ` +
        `McDonald${imText}s Muster GmbH, die McDonald${imText}s Muster.`;
      expect(anonymize(satz, input).text).toMatch(
        /^\[PERSON_1\], Herr \[PERSON_1_NACHNAME\] und \[PERSON_1_VORNAME\].s Haus; \[MANDANT\], die \[MANDANT_KURZ\]\.$/,
      );
    },
  );

  it('führt einen Nachnamen mit verschiedenen Apostrophen als einen Wert', () => {
    const contacts = [{ fullName: "Sean O'Brien" }, { fullName: 'Mary O’Brien' }];
    const input = { client: { name: 'X' }, contacts };
    expect(anonymize("Mary O'Brien und Familie O’Brien", input)).toMatchObject({
      text: '[PERSON_2] und Familie [NAME_1]',
      mapping: { '[PERSON_2]': 'Mary O’Brien', '[NAME_1]': "O'Brien" },
    });
  });

  it.each(APOSTROPHE)('erkennt die fremde Firma mit Apostroph %s vollständig', (apostroph) => {
    expect(anonymize(`gegen McDonald${apostroph}s Muster GmbH`, bekannt).text).toBe(
      'gegen [FIRMA_1]',
    );
  });

  it.each([
    ['Am Alten Markt 12a', 'Am alten Markt 12 a'],
    ['Am Alten Markt 12 a', 'Am alten Markt 12a'],
    ['Am Alten Markt 12a', 'Am Alten Markt 12 A'],
    ['Musterstraße 12a', 'Musterstr. 12 a'],
    ['Musterstraße 12 a', 'Musterstrasse 12a'],
    ['Am Alten Markt 12a-c', 'Am Alten Markt 12 a-c'],
  ])('gleicht den Hausnummernzusatz ab: Stammdaten %s, Text %s', (street, text) => {
    const input = { client: { name: 'X', street }, contacts: [] };
    expect(anonymize(`Haus ${text}, vermietet.`, input).text).toBe('Haus [STRASSE], vermietet.');
  });

  it.each([
    ['Am Alten Markt 12a', 'Am Alten Markt 12 an Dritte', 'Am Alten Markt 12 an Dritte'],
    ['Musterstraße 12a', 'Musterstraße 12 an Dritte', '[STRASSE_KURZ] 12 an Dritte'],
    ['Musterstraße 12', 'Musterstraße 12 an Dritte', '[STRASSE] an Dritte'],
  ])('nimmt hinter der Hausnummer kein Folgewort mit: %s, %s', (street, text, erwartet) => {
    const input = { client: { name: 'X', street }, contacts: [] };
    expect(anonymize(text, input).text).toBe(erwartet);
  });

  it('übergeht Platzhalterwerte in den Stammdaten', () => {
    const text = 'Der Vertrag - geschlossen im Jahr 2026 - gilt 12 Monate.';
    const input = {
      client: { name: 'X', vatId: '-', street: '-', postalCode: '-----', city: '-', email: '-' },
      contacts: [
        { fullName: '-', phone: 'unbekannt' },
        { fullName: '???', phone: 'Durchwahl 12', email: '.' },
      ],
    };
    expect(anonymize(text, input)).toMatchObject({ text, mapping: {} });
  });

  it('verändert gesetzte Platzhalter bei erneutem Lauf nicht', () => {
    const contacts = [{ fullName: 'Erika Ort' }, { fullName: 'Max Person' }];
    const input = { client: { name: 'Mandant', city: 'München' }, contacts };
    const erster = anonymize('ERIKA ORT, Max Person und der Mandant aus München', input);
    expect(erster.text).toBe('[PERSON_1], [PERSON_2] und der [MANDANT] aus [ORT]');
    // Der Versand schickt den bearbeiteten Text noch einmal durch die Ersetzung.
    const zweiter = anonymize(erster.text, input);
    expect(zweiter.text).toBe(erster.text);
    expect(deanonymize(zweiter.text, zweiter.mapping)).toBe(
      'Erika Ort, Max Person und der Mandant aus München',
    );
  });
});
