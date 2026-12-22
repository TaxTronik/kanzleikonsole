'use client';

// Eingabefeld für Beträge und Dezimalzahlen. Textfeld statt `type="number"`: Der
// Browser las dort „1.500“ als 1,5 und verwarf „2.500,00“. Das Feld prüft beim
// Verlassen mit derselben Funktion wie der Server (`lib/betrag.ts` und
// `server/actions/betrag-schema.ts`) und meldet die Regel am Feld. Eine
// unzulässige Eingabe bleibt stehen und hält das native Absenden auf.
//
// Betragsfeld       Zustand oder FormData führen den eingegebenen Text.
// BetragsfeldZahl   Der Zustand des Formulars führt eine Zahl.

import { useEffect, useId, useRef, useState, type ComponentPropsWithoutRef } from 'react';
import { alsZahltext, leseZahl, pruefeZahl, type Zahlregel } from '@/lib/betrag';

type Eingabeattribute = Omit<
  ComponentPropsWithoutRef<'input'>,
  'type' | 'inputMode' | 'value' | 'defaultValue' | 'onChange' | 'min' | 'max' | 'step'
>;

export interface BetragsfeldProps extends Eingabeattribute {
  /** Gesteuert: angezeigter Text. Ohne `value` gilt `defaultValue`. */
  value?: string;
  defaultValue?: string;
  onChange?: (text: string) => void;
  regel?: Zahlregel;
  /** Einheit am rechten Rand des Feldes, z. B. „€“. */
  einheit?: string;
}

export function Betragsfeld({
  value,
  defaultValue = '',
  onChange,
  onBlur,
  onInvalid,
  regel,
  einheit,
  className = 'input',
  ...attribute
}: BetragsfeldProps) {
  const feld = useRef<HTMLInputElement>(null);
  const meldungId = useId();
  const [eigenerText, setEigenerText] = useState(defaultValue);
  const [verlassen, setVerlassen] = useState(false);
  const pruefung = pruefeZahl(value ?? eigenerText, regel);
  const fehler = pruefung.ok ? '' : pruefung.fehler;
  useEffect(() => feld.current?.setCustomValidity(fehler), [fehler]);
  // Ein zurückgesetztes Formular zeigt wieder die Vorbelegung (z. B. nach dem Speichern).
  useEffect(() => {
    const formular = feld.current?.form;
    const zurueckgesetzt = () => {
      setEigenerText(feld.current?.defaultValue ?? '');
      setVerlassen(false);
    };
    formular?.addEventListener('reset', zurueckgesetzt);
    return () => formular?.removeEventListener('reset', zurueckgesetzt);
  }, []);
  const zeigen = verlassen && fehler !== '';
  const beschreibung = [attribute['aria-describedby'], zeigen ? meldungId : null]
    .filter(Boolean)
    .join(' ');

  const eingabe = (
    <input
      autoComplete="off"
      {...attribute}
      ref={feld}
      type="text"
      inputMode="decimal"
      className={einheit ? `${className} pr-8` : className}
      {...(value === undefined ? { defaultValue } : { value })}
      aria-invalid={zeigen || attribute['aria-invalid'] || undefined}
      aria-describedby={beschreibung || undefined}
      onChange={(e) => {
        setEigenerText(e.target.value);
        setVerlassen(false);
        onChange?.(e.target.value);
      }}
      onBlur={(e) => {
        setVerlassen(true);
        onBlur?.(e);
      }}
      onInvalid={(e) => {
        setVerlassen(true);
        onInvalid?.(e);
      }}
    />
  );

  return (
    <>
      {einheit ? (
        <span className="relative block">
          {eingabe}
          <span
            className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted"
            aria-hidden="true"
          >
            {einheit}
          </span>
        </span>
      ) : (
        eingabe
      )}
      {zeigen ? (
        <span id={meldungId} className="mt-1 block text-sm text-red-700">
          {fehler}
        </span>
      ) : null}
    </>
  );
}

export interface BetragsfeldZahlProps extends Omit<
  BetragsfeldProps,
  'value' | 'defaultValue' | 'onChange'
> {
  /** `NaN` steht für eine unlesbare Eingabe. */
  wert: number | null;
  /** Lesbar → Zahl; leer → `leerAls`; unlesbar → `NaN` (vor dem Speichern abweisen). */
  onWert: (wert: number | null) => void;
  leerAls?: number | null;
}

export function BetragsfeldZahl({
  wert,
  onWert,
  leerAls = null,
  regel,
  ...attribute
}: BetragsfeldZahlProps) {
  const stellen = regel?.nachkommastellen ?? 2;
  const [text, setText] = useState(() => alsZahltext(wert, stellen));
  const alsWert = (eingabe: string) => {
    const gelesen = leseZahl(eingabe, stellen);
    if (gelesen === 'fehler') return Number.NaN;
    return gelesen ?? leerAls;
  };
  // Der eigene Text gilt, solange er den Wert des Formulars beschreibt; setzt das
  // Formular einen anderen Wert (Vorschlag, Auswahl), erscheint dieser.
  const angezeigt = Object.is(alsWert(text), wert) ? text : alsZahltext(wert, stellen);
  return (
    <Betragsfeld
      {...attribute}
      {...(regel ? { regel } : {})}
      value={angezeigt}
      onChange={(eingabe) => {
        setText(eingabe);
        onWert(alsWert(eingabe));
      }}
    />
  );
}
