// Erstes Blatt einer XLSX als Zeilen, ohne fachliche Deutung.

import type { Ergebnis } from '../../antworten';
import { MAX_ZEILEN, MAX_ZELLEN } from '../../protokoll';
import { readXlsx, XlsxReadError, type XlsxSheet, type XlsxValue } from '../../xlsx/read-xlsx';
import { NichtLesbar, type Gelesen } from './ergebnis';

type Zeilen = NonNullable<Ergebnis<'tabelle'>['zeilen']>;
type Zelle = Zeilen[number]['zellen'][number];

function liesBlatt(bytes: Uint8Array): XlsxSheet | undefined {
  try {
    return readXlsx(bytes)[0];
  } catch (e) {
    if (e instanceof XlsxReadError) throw new NichtLesbar(e.message);
    throw e;
  }
}

function zelle(wert: XlsxValue): Zelle {
  if (!(wert instanceof Date)) return wert;
  // Excel zählt von 1900 bis zum Jahr 9999; Zahlen weit außerhalb sind kein Datum, und das
  // Protokoll kennt nur vierstellige Jahre.
  const jahr = wert.getUTCFullYear();
  if (!(jahr >= 0 && jahr <= 9999)) {
    throw new NichtLesbar('Eine Zelle enthält kein gültiges Datum.');
  }
  return { datum: wert.toISOString() };
}

export function liesTabelle(bytes: Uint8Array): Gelesen<Ergebnis<'tabelle'>> {
  const blatt = liesBlatt(bytes);
  if (!blatt) return { kopf: { zeilen: null } };
  const zeilen: Zeilen = [];
  let zellen = 0;
  blatt.rows.forEach((werte, nr) => {
    const erste = werte[0] ?? null;
    if (erste === null || erste === '') return;
    zellen += werte.length;
    if (zeilen.length >= MAX_ZEILEN || zellen > MAX_ZELLEN) {
      throw new NichtLesbar('Die Tabelle hat zu viele Zeilen oder Spalten.', 'zu-umfangreich');
    }
    zeilen.push({ nr, zellen: werte.map(zelle) });
  });
  return { kopf: { zeilen } };
}
