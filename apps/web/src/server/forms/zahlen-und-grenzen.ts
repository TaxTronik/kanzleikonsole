// Zahlen und Grenzen dynamischer Formularfelder. Wie `validate-answers.ts` läuft das
// Modul auf dem Server und im Browser.
//
// Fachkatalog: FORM-SCHEMA-SNAPSHOT-001. Der Editor prüft und vereinheitlicht
// Minimum und Maximum beim Speichern der Vorlage. Bereits zugewiesene Formulare
// tragen Grenzen aus der Zeit davor als Freitext in ihrem unveränderlichen Stand;
// sie werden in der Schreibweise gelesen, in der die Kanzlei sie eingegeben hat.

import type { FormFieldType } from '@prisma/client';
import { alsZahltext, pruefeZahl, type Zahlregel } from '@/lib/betrag';
import { fmtEUR, isCalendarDay } from '@/lib/fmt';

export type Zahlentyp = 'NUMBER' | 'MONEY';
/** Grenzen hat nur, wer sich ordnen lässt: Zahlen und Daten. */
export type Grenzart = 'zahl' | 'datum' | null;

const FORMAT: Record<Zahlentyp, Zahlregel & { nachkommastellen: number }> = {
  NUMBER: { nachkommastellen: 6, art: 'zahl' },
  MONEY: { nachkommastellen: 2 },
};

export function istZahlenfeld(type: string): type is Zahlentyp {
  return type === 'NUMBER' || type === 'MONEY';
}

export function grenzart(type: FormFieldType): Grenzart {
  if (istZahlenfeld(type)) return 'zahl';
  return type === 'DATE' ? 'datum' : null;
}

/** Schreibweise eines Zahlenfelds ohne Grenzen. */
export function zahlformat(type: Zahlentyp): Zahlregel {
  return FORMAT[type];
}

/** Gespeicherte Zahl, Grenze oder Vorbelegung lesen; leer → `null`. */
export function leseGespeicherteZahl(raw: string | null): number | null | 'fehler' {
  if (raw === null) return null;
  const gelesen = pruefeZahl(raw, FORMAT.NUMBER);
  if (gelesen.ok) return gelesen.wert;
  // Früher galt `Number()`: „0.125“ und „1234.567“ bleiben, was sie waren.
  const alt = Number(raw);
  return Number.isFinite(alt) ? alt : 'fehler';
}

/** Datumsgrenze als JJJJ-MM-TT; gelesen wird auch TT.MM.JJJJ. */
export function leseDatumsgrenze(raw: string | null): string | null | 'fehler' {
  const text = raw?.trim() ?? '';
  if (text === '') return null;
  const deutsch = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text);
  const iso = deutsch
    ? `${deutsch[3]}-${deutsch[2]!.padStart(2, '0')}-${deutsch[1]!.padStart(2, '0')}`
    : text;
  return isCalendarDay(iso) ? iso : 'fehler';
}

/** Regel für das Eingabefeld; unlesbare Altgrenzen meldet erst die Antwortprüfung. */
export function zahlregel(feld: {
  type: Zahlentyp;
  minValue: string | null;
  maxValue: string | null;
}): Zahlregel {
  const min = leseGespeicherteZahl(feld.minValue);
  const max = leseGespeicherteZahl(feld.maxValue);
  return {
    ...FORMAT[feld.type],
    ...(typeof min === 'number' ? { min } : {}),
    ...(typeof max === 'number' ? { max } : {}),
  };
}

/** Gespeicherte Zahl als Eingabetext; Unlesbares bleibt sichtbar. */
export function gespeicherteZahlAlsText(type: Zahlentyp, raw: string): string {
  const wert = leseGespeicherteZahl(raw);
  return wert === 'fehler' ? raw : alsZahltext(wert, FORMAT[type].nachkommastellen);
}

/** Zahl einer Antwort zum Lesen; ohne Tausenderpunkte, sie kann auch ein Jahr sein. */
export function antwortzahlAlsText(type: FormFieldType, wert: number): string {
  return type === 'MONEY' ? fmtEUR(wert) : alsZahltext(wert, FORMAT.NUMBER.nachkommastellen);
}

/** Gespeicherte Grenze als Eingabetext des Editors; Unlesbares bleibt sichtbar. */
export function grenzeAlsText(type: FormFieldType, raw: string): string {
  if (istZahlenfeld(type)) return gespeicherteZahlAlsText(type, raw);
  if (type !== 'DATE') return raw;
  const datum = leseDatumsgrenze(raw);
  return datum === 'fehler' ? raw : (datum ?? '');
}

type Grenze = { ok: true; wert: number | string | null } | { ok: false; fehler: string };

function pruefeGrenze(type: FormFieldType, raw: string | null, name: string): Grenze {
  if (istZahlenfeld(type)) {
    return pruefeZahl(raw ?? '', { ...FORMAT[type], bezeichnung: name });
  }
  if (type !== 'DATE') return { ok: true, wert: null };
  const wert = leseDatumsgrenze(raw);
  return wert === 'fehler'
    ? { ok: false, fehler: `${name}: Bitte ein gültiges Datum angeben.` }
    : { ok: true, wert };
}

export type Grenzen =
  { ok: true; minValue: string | null; maxValue: string | null } | { ok: false; fehler: string };

interface Grenzfeld {
  label: string;
  type: FormFieldType;
  minValue: string | null;
  maxValue: string | null;
}

/** Minimum und Maximum einer Vorlage prüfen und in eine Schreibweise bringen. */
export function pruefeGrenzen(feld: Grenzfeld): Grenzen {
  const min = pruefeGrenze(feld.type, feld.minValue, `„${feld.label}“: Minimum`);
  if (!min.ok) return min;
  const max = pruefeGrenze(feld.type, feld.maxValue, `„${feld.label}“: Maximum`);
  if (!max.ok) return max;
  if (min.wert !== null && max.wert !== null && min.wert > max.wert) {
    return {
      ok: false,
      fehler: `„${feld.label}“: Minimum darf nicht über dem Maximum liegen.`,
    };
  }
  const alsText = (wert: number | string | null) =>
    typeof wert === 'number' ? alsZahltext(wert, FORMAT.NUMBER.nachkommastellen) : wert;
  return { ok: true, minValue: alsText(min.wert), maxValue: alsText(max.wert) };
}

/** Prisma-Auswahl der Felder für `zuweisungsfehler`. */
export const GRENZFELDER = { label: true, type: true, minValue: true, maxValue: true } as const;

function grenzenmangel(feld: Grenzfeld): string | null {
  const art = grenzart(feld.type);
  if (art === null) return null;
  const lies = art === 'zahl' ? leseGespeicherteZahl : leseDatumsgrenze;
  const min = lies(feld.minValue);
  const max = lies(feld.maxValue);
  if (min === 'fehler') return 'das Minimum ist nicht lesbar';
  if (max === 'fehler') return 'das Maximum ist nicht lesbar';
  if (min !== null && max !== null && min > max) return 'das Minimum liegt über dem Maximum';
  return null;
}

/**
 * Vorlagen aus der Zeit vor `pruefeGrenzen` können Grenzen tragen, die jede Antwort
 * abweisen. Die Zuweisung fröre sie ein; deshalb prüft jeder Einstieg, der einen
 * Formularvorgang anlegt, zuerst hier. Liefert die Meldung oder `null`.
 */
export function zuweisungsfehler(
  felder: readonly Grenzfeld[],
  abhilfe = 'Bitte zuerst die Vorlage korrigieren.',
): string | null {
  for (const feld of felder) {
    const mangel = grenzenmangel(feld);
    if (mangel) {
      return `Das Formular lässt sich so nicht ausfüllen: Bei „${feld.label}“ ${mangel}. ${abhilfe}`;
    }
  }
  return null;
}

/** Wie `zuweisungsfehler` für eine Vorlage; ohne Felder erreicht sie keinen Mandanten. */
export function vorlagenfehler(felder: readonly Grenzfeld[]): string | null {
  if (felder.length === 0) {
    return 'Die Formularvorlage hat keine Felder. Bitte zuerst die Vorlage korrigieren.';
  }
  return zuweisungsfehler(felder);
}
