// TCMS s8: Entwurfsformular der Durchführung (Bereich C). Freitexte (Kommentare,
// Bemerkungen) prüfen die Basisregel des Vertrags als Feldfehler mit dessen
// Text statt still zu ändern; zu lange Texte sind Feldfehler, nie gekürzt.
// Vollprüfung 2026-12-21 (N64): Zeilenumbrüche zählen wie im Eingabefeld.
// Fachkatalog: TCMS-DIENST-001
import { TEXT_UNZULAESSIG_MELDUNG } from '@taxtronik/tcms-contract';
import { describe, expect, it } from 'vitest';
import { tcmsFixtures } from '@/__tests__/tcms-fixtures';
import { befundAusFormular, speichernAusFormular } from '../formular';

function formular(felder: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(felder)) fd.append(k, v);
  return fd;
}

/** Übertragung wie vom Browser: multipart macht aus jedem Zeilenumbruch CRLF. */
const ueberMultipart = (fd: FormData): Promise<FormData> => new Response(fd).formData();

describe('speichernAusFormular', () => {
  const d = tcmsFixtures.durchfuehrungMitBefund();

  it('NUL in Kommentar und Bemerkung: Feldfehler, kein Body', () => {
    // Einzelne Surrogate kommen über FormData nicht an (USVString: U+FFFD).
    expect(formular({ x: String.fromCharCode(0xd800) }).get('x')).toBe('\ufffd');
    const r = speichernAusFormular(
      formular({
        schritt_0_kommentar: 'Abgleich\u0000',
        [`bemerkung_${d.kontrolle.kennzahlen[0]!.key}`]: 'Hin\u0000weis',
        ergebnisKommentar: 'in Ordnung',
      }),
      d,
    );
    expect(r).toMatchObject({
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      fieldErrors: {
        schritt_0_kommentar: [`Kommentar zu Schritt 1: ${TEXT_UNZULAESSIG_MELDUNG}`],
        [`bemerkung_${d.kontrolle.kennzahlen[0]!.key}`]: [
          `Bemerkung ${d.kontrolle.kennzahlen[0]!.label}: ${TEXT_UNZULAESSIG_MELDUNG}`,
        ],
      },
    });
  });

  it('Richtungssteuerzeichen (TCMS s9, „Trojan Source“): Feldfehler „Unzulässige Zeichen“; ZWJ, VS16, LRM bleiben erlaubt', () => {
    for (const zeichen of [0x202a, 0x202e, 0x2066, 0x2069]) {
      const r = speichernAusFormular(
        formular({ schritt_0_kommentar: `Betrag${String.fromCodePoint(zeichen)} 120` }),
        d,
      );
      expect(r, zeichen.toString(16)).toMatchObject({
        ok: false,
        fieldErrors: { schritt_0_kommentar: ['Kommentar zu Schritt 1: Unzulässige Zeichen'] },
      });
    }
    const erlaubt = `Team ${String.fromCodePoint(0x1f469, 0x200d, 0x1f4bb, 0x2764, 0xfe0f)} \u200e`;
    expect(speichernAusFormular(formular({ schritt_0_kommentar: erlaubt }), d).ok).toBe(true);
  });

  it('Kommentar an der Höchstlänge mit Zeilenumbrüchen: vollständig, Umbrüche als LF', async () => {
    const zeile = 'x'.repeat(99);
    const text = `${`${zeile}\n`.repeat(39)}${zeile}!`;
    expect(text).toHaveLength(4000);
    const fd = await ueberMultipart(formular({ ergebnisKommentar: text }));
    expect(String(fd.get('ergebnisKommentar'))).toHaveLength(4039);
    const r = speichernAusFormular(fd, d);
    expect(r).toMatchObject({ ok: true, eingabe: { ergebnisKommentar: text } });
  });

  it('über der Höchstlänge: Feldfehler je Feld, nichts wird still gekürzt', () => {
    const bemerkung = `bemerkung_${d.kontrolle.kennzahlen[0]!.key}`;
    const r = speichernAusFormular(
      formular({
        schritt_0_kommentar: 'x'.repeat(2001),
        [bemerkung]: 'x'.repeat(1001),
        ergebnisKommentar: 'x'.repeat(4001),
      }),
      d,
    );
    expect(r).toMatchObject({
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      fieldErrors: {
        schritt_0_kommentar: ['Kommentar zu Schritt 1: Höchstens 2.000 Zeichen.'],
        [bemerkung]: [`Bemerkung ${d.kontrolle.kennzahlen[0]!.label}: Höchstens 1.000 Zeichen.`],
        ergebnisKommentar: ['Kommentar zum Ergebnis: Höchstens 4.000 Zeichen.'],
      },
    });
  });

  it('Sachverhalt der Feststellung beim Gegenzeichnen: Umbrüche zählen einfach', async () => {
    const sachverhalt = `${'x'.repeat(3990)}\n${'y'.repeat(9)}`;
    const fd = await ueberMultipart(
      formular({
        fTitel: 'Clearingkonto mit Restsaldo',
        fSachverhalt: sachverhalt,
        fKlasse: 'DURCHFUEHRUNGSMANGEL',
        fSchwere: 'GERING',
        fAuswirkung: 'UNKLAR',
        fRisiko: tcmsFixtures.risikoEcUst01().risiko.id,
      }),
    );
    expect(befundAusFormular(fd)).toMatchObject({ ok: true, feststellung: { sachverhalt } });
  });

  it('Feststellung ohne Risiko nur, wenn der Dialog keines anbieten konnte (Befund 42)', () => {
    const felder = {
      fTitel: 'Kenntnisnahme fehlt',
      fSachverhalt: 'Zwei Personen haben die Richtlinie nicht bestätigt.',
      fKlasse: 'DURCHFUEHRUNGSMANGEL',
      fSchwere: 'MITTEL',
      fAuswirkung: 'UNKLAR',
    };
    expect(befundAusFormular(formular(felder))).toMatchObject({
      ok: false,
      fieldErrors: { fRisiko: ['Bitte mindestens ein betroffenes Risiko wählen.'] },
    });
    expect(befundAusFormular(formular({ ...felder, fOhneRisiko: '1' }))).toMatchObject({
      ok: true,
      feststellung: { risikoIds: [] },
    });
  });
});
