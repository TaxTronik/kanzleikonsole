// =============================================================================
// Formulare der Kontrolldurchführung → Body des Vertrags (TCMS Stufe 3,
// Bereich C; aus der Demo server/durchfuehrung-daten.ts `speichernAls`).
//
// Die Struktur (Anzahl Schritte, Kennzahlen) kommt aus der zuvor gelesenen
// Durchführung des Dienstes, nie aus dem Formular; das Formular liefert nur
// die Eingaben. Ob gespeichert bzw. eingereicht werden darf und ob die Angaben
// vollständig sind, prüft der Dienst. Das Portal liest dasselbe Formular über
// dieselbe Feldlogik (`eingabenLesen`, server/tcms/portal/aufgabe.ts).
// =============================================================================

import {
  DF_MAX_ERGEBNIS_KOMMENTAR,
  DF_MAX_SCHRITT_KOMMENTAR,
  DF_MAX_WERT_BEMERKUNG,
  GegenzeichnungFeststellungSchema,
  type DurchfuehrungDetail,
} from '@taxtronik/tcms-contract';
import type { z } from 'zod';
import { BETRAG_FORMAT, leseZahl } from '@/lib/betrag';
import { BEFUND_FELD, BEFUND_OHNE_RISIKO } from '@/lib/tcms-befund-felder';
import { formText, germanFieldError, validationFailure } from '@/server/actions/form-data';
import type { ActionResult } from '@/server/actions/types';
import { freitextFehler } from '@/server/tcms/zeichen';

type Fehlschlag = ActionResult & { ok: false; error: string };

export interface SpeichernEingabe {
  schritte: { erledigt: boolean; kommentar: string }[];
  werte: { key: string; wert: number | null; bemerkung: string; erklaert: boolean }[];
  ergebnis: 'OHNE_BEFUND' | 'MIT_BEFUND' | null;
  ergebnisKommentar: string | null;
}

/** Aufbau laut Dienst (Durchführung der Kanzlei bzw. Kontrollaufgabe im Portal). */
type Aufbau = Pick<DurchfuehrungDetail, 'schritte'> & {
  kontrolle: Pick<DurchfuehrungDetail['kontrolle'], 'kennzahlen'>;
};

/**
 * Liest die Felder `schritt_<i>_erledigt|kommentar`, `wert_<key>`,
 * `bemerkung_<key>`, `erklaert_<key>`, `ergebnis` und `ergebnisKommentar`.
 * Unlesbare Beträge (`unlesbar`: Bezeichnungen), unzulässige Zeichen und zu
 * lange Texte sind Feldfehler: Eingaben werden nie still geändert oder gekürzt.
 * Jede Meldung nennt ihr Feld, weil die Zusammenfassung unter dem Formular steht.
 * `feld` liefert Texte mit LF-Umbrüchen (`formText` bzw. `parseFormData`).
 */
export function eingabenLesen(
  aufbau: Aufbau,
  feld: (name: string) => string,
): { eingabe: SpeichernEingabe; fieldErrors: Record<string, string[]>; unlesbar: string[] } {
  const fieldErrors: Record<string, string[]> = {};
  const unlesbar: string[] = [];
  const freitext = (name: string, bezeichnung: string, max: number): string => {
    const wert = feld(name).trim();
    const fehler = freitextFehler(wert, max);
    if (fehler !== null) fieldErrors[name] = [`${bezeichnung}: ${fehler}`];
    return wert;
  };
  const schritte = aufbau.schritte.map((_, i) => ({
    erledigt: feld(`schritt_${i}_erledigt`) === 'on',
    kommentar: freitext(
      `schritt_${i}_kommentar`,
      `Kommentar zu Schritt ${i + 1}`,
      DF_MAX_SCHRITT_KOMMENTAR,
    ),
  }));
  const werte: SpeichernEingabe['werte'] = [];
  for (const k of aufbau.kontrolle.kennzahlen) {
    const bemerkung = freitext(`bemerkung_${k.key}`, `Bemerkung ${k.label}`, DF_MAX_WERT_BEMERKUNG);
    const erklaert = feld(`erklaert_${k.key}`) === 'on';
    // Differenzkennzahlen berechnet das Tax-CMS.
    const wert = k.differenzAus ? null : leseZahl(feld(`wert_${k.key}`));
    if (wert === 'fehler') {
      unlesbar.push(k.label);
      fieldErrors[`wert_${k.key}`] = [`${k.label}: ${BETRAG_FORMAT}`];
    } else werte.push({ key: k.key, wert, bemerkung, erklaert });
  }
  const ergebnisKommentar =
    freitext('ergebnisKommentar', 'Kommentar zum Ergebnis', DF_MAX_ERGEBNIS_KOMMENTAR) || null;
  const e = feld('ergebnis');
  const ergebnis = e === 'OHNE_BEFUND' || e === 'MIT_BEFUND' ? e : null;
  return { eingabe: { schritte, werte, ergebnis, ergebnisKommentar }, fieldErrors, unlesbar };
}

/**
 * Entwurfsformular der Kanzlei. Feldfehler (`eingabenLesen`) enden ohne
 * Dienstaufruf.
 */
export function speichernAusFormular(
  formData: FormData,
  d: Aufbau,
): { ok: true; eingabe: SpeichernEingabe; einreichen: boolean } | Fehlschlag {
  const { eingabe, fieldErrors, unlesbar } = eingabenLesen(d, (name) => formText(formData, name));
  if (Object.keys(fieldErrors).length > 0) {
    return {
      ok: false,
      error:
        unlesbar.length > 0
          ? `Bitte Beträge im Format 1.234,56 angeben: ${unlesbar.join(', ')}.`
          : 'Bitte prüfen Sie die markierten Angaben.',
      errorCode: 'VALIDATION_ERROR',
      fieldErrors,
    };
  }
  return { ok: true, eingabe, einreichen: formText(formData, 'absicht') === 'einreichen' };
}

export type BefundEingabe = z.output<typeof GegenzeichnungFeststellungSchema>;

/**
 * Inline-Feststellung beim Gegenzeichnen (nur wenn das Formular sie enthält).
 * Geprüft mit dem Schema des Vertrags; Fehler landen am Formularfeld. Ohne
 * Risiko geht es nur, wenn der Dialog keines anbieten konnte; ob wirklich keines
 * verknüpft ist, prüft der Dienst.
 */
export function befundAusFormular(
  formData: FormData,
): { ok: true; feststellung: BefundEingabe | undefined } | Fehlschlag {
  if (!formData.has(BEFUND_FELD.titel)) return { ok: true, feststellung: undefined };
  const roh = {
    titel: formText(formData, BEFUND_FELD.titel),
    sachverhalt: formText(formData, BEFUND_FELD.sachverhalt),
    klasse: formText(formData, BEFUND_FELD.klasse),
    schwere: formText(formData, BEFUND_FELD.schwere),
    auswirkung: formText(formData, BEFUND_FELD.auswirkung),
    risikoIds: [
      ...new Set(
        formData.getAll(BEFUND_FELD.risikoIds).filter((v): v is string => typeof v === 'string'),
      ),
    ],
  };
  const geprueft = GegenzeichnungFeststellungSchema.safeParse(roh, { error: germanFieldError });
  const fehler = (geprueft.error?.issues ?? []).map((i) => ({
    path: [BEFUND_FELD[String(i.path[0]) as keyof typeof BEFUND_FELD] ?? '_form'],
    message: i.message,
  }));
  if (roh.risikoIds.length === 0 && !formData.has(BEFUND_OHNE_RISIKO)) {
    fehler.push({
      path: [BEFUND_FELD.risikoIds],
      message: 'Bitte mindestens ein betroffenes Risiko wählen.',
    });
  }
  if (!geprueft.success || fehler.length > 0) return validationFailure(fehler);
  return { ok: true, feststellung: geprueft.data };
}
