'use client';

// =============================================================================
// Kontrollaufgabe im Portal bearbeiten (TCMS Stufe 3, Bereich D; aus der Demo
// components/durchfuehrung/editor.tsx, Variante „portal“, und
// components/durchfuehrung/formulare.tsx, EntwurfFormular).
//
// Schritte, Werte und Ergebnis gehören über das `form`-Attribut zum Formular
// der Fußleiste („Entwurf speichern“ / „Übermitteln“); dazwischen steht die
// Anlagen-Karte mit ihrem eigenen Upload-Formular (Slot). Absenden ohne Reset,
// damit Eingaben bei einer Ablehnung erhalten bleiben.
//
// Abweichung von der Demo: keine Toleranz- und Differenzrechnung im Browser.
// Differenzen, Abweichungen und Toleranzlage liefert das Tax-CMS für den
// gespeicherten Stand (`pruefung.kennzahlen`, TCMS s7); die Seite zeigt sie –
// dieselben Werte wie in der Kanzlei.
// =============================================================================

import { useId, useState, type ReactNode } from 'react';
import { Send, Save, TriangleAlert, Check } from 'lucide-react';
import { fmtEur } from '@taxtronik/tcms-domain';
import { FieldError, fieldErrorProps } from '@/components/form-errors';
import { TcmsErgebnisMeldung } from '../ereignisse/aktionen';
import { useTcmsFormular, type TcmsFormAktion } from '../formular';
import { Betragsfeld } from '@/components/ui/betragsfeld';
import { alsEingabe } from '@/lib/betrag';
import { LAGE_BADGE, LAGE_TEXT, type KennzahlPruefung } from '../durchfuehrung/werte';
import { TCMS_TEXT_ISOLIERT, TcmsText } from '@/components/tcms/text';

export interface EditorSchritt {
  titel: string;
  hinweis: string;
  erledigt: boolean;
  kommentar: string;
}

export interface EditorKennzahl {
  key: string;
  label: string;
  sollEur: number | null;
  differenzAus?: [string, string] | undefined;
}

export interface EditorWert {
  key: string;
  wert: number | null;
  bemerkung: string;
  erklaert: boolean;
}

type ErgebnisWahl = 'OHNE_BEFUND' | 'MIT_BEFUND';

const OPTIONEN: ReadonlyArray<{
  wert: ErgebnisWahl;
  text: string;
  ton: string;
  Icon: typeof Check;
}> = [
  {
    wert: 'OHNE_BEFUND',
    text: 'keine Auffälligkeiten festgestellt',
    ton: 'chip-green',
    Icon: Check,
  },
  {
    wert: 'MIT_BEFUND',
    text: 'Auffälligkeiten festgestellt (bitte kommentieren)',
    ton: 'chip-amber',
    Icon: TriangleAlert,
  },
];

/** Meldung des Servers unter dem Feld `name`. */
function FeldMeldung({
  name,
  fieldErrors,
  formId,
}: {
  name: string;
  fieldErrors: Record<string, string[]> | undefined;
  formId: string;
}) {
  return <FieldError name={name} errors={fieldErrors?.[name]} prefix={formId} />;
}

/** Kennzahlen der Kontrolle mit Werten, Soll und Bemerkung. */
function WerteKarte({
  formId,
  form,
  kannSenden,
  kennzahlen,
  werte,
  berechnet,
  toleranzEur,
  periodeLabel,
  fieldErrors,
}: {
  formId: string;
  form: string | undefined;
  kannSenden: boolean;
  kennzahlen: readonly EditorKennzahl[];
  werte: readonly EditorWert[];
  /** Werte, Abweichung und Lage des gespeicherten Stands laut Dienst. */
  berechnet: readonly KennzahlPruefung[];
  toleranzEur: number | null;
  periodeLabel: string;
  fieldErrors: Record<string, string[]> | undefined;
}) {
  const wertJe = new Map(werte.map((w) => [w.key, w]));
  const pruefungJe = new Map(berechnet.map((k) => [k.key, k] as const));
  const f = form;
  return (
    <section className="card overflow-x-auto" aria-labelledby={`${formId}-werte`}>
      <div className="card-header">
        <h2 id={`${formId}-werte`} className="text-sm font-semibold text-primary">
          Werte
        </h2>
        <span className="text-xs text-muted">
          Beträge in Euro
          {toleranzEur != null ? ` · Toleranz ±${fmtEur(toleranzEur)}` : ''}
        </span>
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th scope="col" className="th">
              Kennzahl
            </th>
            <th scope="col" className="th text-right">
              Wert {periodeLabel}
            </th>
            <th scope="col" className="th text-right">
              Soll
            </th>
            <th scope="col" className="th">
              Bemerkung
            </th>
          </tr>
        </thead>
        <tbody>
          {kennzahlen.map((k) => {
            const w = wertJe.get(k.key);
            const p = pruefungJe.get(k.key);
            const feld = `wert_${k.key}`;
            const bemerkung = `bemerkung_${k.key}`;
            return (
              <tr key={k.key} className="border-t border-default align-top">
                <th scope="row" className="px-4 py-2 text-left font-normal">
                  <TcmsText>{k.label}</TcmsText>
                  {p?.lage && (p.lage !== 'OK' || k.differenzAus) ? (
                    <span className={`${LAGE_BADGE[p.lage]} ml-2`}>{LAGE_TEXT[p.lage]}</span>
                  ) : null}
                </th>
                <td className="px-4 py-2 td-num">
                  {k.differenzAus ? (
                    <span className="font-mono font-semibold">
                      {p ? fmtEur(p.wert) : '—'}
                      <span className="sr-only"> (berechnet vom Tax-CMS)</span>
                    </span>
                  ) : kannSenden ? (
                    <>
                      <Betragsfeld
                        id={`${formId}-${feld}`}
                        className="input font-mono text-right w-36"
                        name={feld}
                        form={f}
                        defaultValue={alsEingabe(w?.wert)}
                        placeholder="0,00"
                        aria-label={k.label}
                        {...fieldErrorProps(feld, fieldErrors, { prefix: formId })}
                      />
                      <FeldMeldung name={feld} fieldErrors={fieldErrors} formId={formId} />
                    </>
                  ) : (
                    fmtEur(w?.wert ?? null)
                  )}
                </td>
                <td className="px-4 py-2 td-num text-muted">
                  {k.sollEur != null ? fmtEur(k.sollEur) : '—'}
                </td>
                <td className="px-4 py-2 min-w-[14rem]">
                  {kannSenden ? (
                    <div className="space-y-1">
                      <input
                        className="input text-sm"
                        name={bemerkung}
                        form={f}
                        defaultValue={w?.bemerkung ?? ''}
                        placeholder="Erläuterung einer Abweichung"
                        aria-label={`Bemerkung ${k.label}`}
                        maxLength={1000}
                        {...fieldErrorProps(bemerkung, fieldErrors, { prefix: formId })}
                      />
                      <FeldMeldung name={bemerkung} fieldErrors={fieldErrors} formId={formId} />
                      <label className="inline-flex items-center gap-1.5 text-xs text-secondary">
                        <input
                          type="checkbox"
                          name={`erklaert_${k.key}`}
                          form={f}
                          defaultChecked={w?.erklaert ?? false}
                        />
                        Abweichung erklärt
                      </label>
                    </div>
                  ) : w?.bemerkung ? (
                    w.bemerkung
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="hint px-4 pb-3">
        Differenzen und die Lage zur Toleranz berechnet das Tax-CMS für den gespeicherten Stand;
        nach Änderungen zuerst speichern.
      </p>
    </section>
  );
}

/** Bei einer neuen Fassung gelten die Schritte der gelesenen Aufgabe. */
function useSchritte(bisher: string, schritte: readonly EditorSchritt[]) {
  const [eingabe, setEingabe] = useState<{ bisher: string; erledigt: boolean[] } | null>(null);
  const erledigt = eingabe?.bisher === bisher ? eingabe.erledigt : schritte.map((s) => s.erledigt);
  function setzeSchritt(index: number, wert: boolean) {
    const naechste = [...erledigt];
    naechste[index] = wert;
    setEingabe({ bisher, erledigt: naechste });
  }
  return { erledigt, setzeSchritt };
}

export function AufgabeEditor({
  aktion,
  bisher,
  bearbeitbar,
  sperrGrund,
  schritte,
  kennzahlen,
  werte,
  berechnet,
  toleranzEur,
  periodeLabel,
  ergebnis,
  ergebnisKommentar,
  minBefund,
  einreichenLabel,
  fussleiste,
  anlagen,
}: {
  /** Speichern/Übermitteln (gebunden an die Aufgabe); null: keine Bearbeitung. */
  aktion: TcmsFormAktion | null;
  bisher: string;
  bearbeitbar: boolean;
  /** Grund laut Dienst, warum nicht bearbeitet werden kann. */
  sperrGrund: string | null;
  schritte: readonly EditorSchritt[];
  kennzahlen: readonly EditorKennzahl[];
  werte: readonly EditorWert[];
  /** Kennzahlen außerhalb der Toleranz laut Prüfung des Dienstes. */
  /** `pruefung.kennzahlen` des gespeicherten Stands (TCMS s7). */
  berechnet: readonly KennzahlPruefung[];
  toleranzEur: number | null;
  periodeLabel: string;
  ergebnis: ErgebnisWahl | null;
  ergebnisKommentar: string | null;
  minBefund: number;
  einreichenLabel: string;
  /** Fußleiste anzeigen (offene Aufgabe); gesperrt mit Grund, wenn nicht bearbeitbar. */
  fussleiste: boolean;
  anlagen: ReactNode;
}) {
  const formId = useId();
  const kannSenden = bearbeitbar && aktion !== null;
  const f = kannSenden ? formId : undefined;
  const { erledigt, setzeSchritt } = useSchritte(bisher, schritte);
  const {
    ergebnis: antwort,
    laeuft,
    onSubmit,
  } = useTcmsFormular(
    aktion ?? (async () => ({ ok: false, error: sperrGrund ?? 'Bearbeitung nicht möglich.' })),
    { zuruecksetzen: false },
  );
  const fieldErrors = antwort && !antwort.ok ? antwort.fieldErrors : undefined;
  const anzahlErledigt = erledigt.filter(Boolean).length;
  const alleErledigt = schritte.length > 0 && anzahlErledigt === schritte.length;

  // Die Felder entstehen mit jedem Stand neu. Anlagen und Fußleiste nicht: Eine
  // gewählte Datei, ihr Hinweis und der Fokus auf dem Knopf bleiben stehen.
  return (
    <>
      <section key={`schritte-${bisher}`} className="card" aria-labelledby={`${formId}-schritte`}>
        <div className="card-header">
          <h2 id={`${formId}-schritte`} className="text-sm font-semibold text-primary">
            Schritte
          </h2>
          <span className={alleErledigt ? 'badge-green' : 'badge-gray'}>
            {anzahlErledigt} von {schritte.length} erledigt
          </span>
        </div>
        {schritte.length === 0 ? (
          <p className="p-6 text-sm text-muted">
            Für diese Kontrollversion sind keine Schritte hinterlegt.
          </p>
        ) : (
          <ol className="p-4 space-y-3">
            {schritte.map((s, i) => (
              <li key={i} className="rounded border border-default p-3">
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    id={`${formId}-schritt-${i}`}
                    name={`schritt_${i}_erledigt`}
                    form={f}
                    className="mt-1"
                    checked={erledigt[i] ?? false}
                    disabled={!kannSenden}
                    onChange={(e) => setzeSchritt(i, e.target.checked)}
                  />
                  <label htmlFor={`${formId}-schritt-${i}`} className="grow">
                    <span className="block text-sm font-medium text-primary">
                      {i + 1} · <TcmsText>{s.titel}</TcmsText>
                    </span>
                    <span className="block text-xs text-muted mt-0.5">
                      <TcmsText>{s.hinweis}</TcmsText>
                    </span>
                  </label>
                </div>
                {kannSenden ? (
                  <>
                    <input
                      className="input mt-2 text-sm"
                      name={`schritt_${i}_kommentar`}
                      form={f}
                      defaultValue={s.kommentar}
                      placeholder="Kommentar (optional)"
                      aria-label={`Kommentar zu Schritt ${i + 1}`}
                      maxLength={2000}
                      {...fieldErrorProps(`schritt_${i}_kommentar`, fieldErrors, {
                        prefix: formId,
                      })}
                    />
                    <FeldMeldung
                      name={`schritt_${i}_kommentar`}
                      fieldErrors={fieldErrors}
                      formId={formId}
                    />
                  </>
                ) : s.kommentar ? (
                  <p className="text-xs text-secondary mt-2">
                    Kommentar: <TcmsText>{s.kommentar}</TcmsText>
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </section>

      {kennzahlen.length > 0 ? (
        <WerteKarte
          key={`werte-${bisher}`}
          formId={formId}
          form={f}
          kannSenden={kannSenden}
          kennzahlen={kennzahlen}
          werte={werte}
          berechnet={berechnet}
          toleranzEur={toleranzEur}
          periodeLabel={periodeLabel}
          fieldErrors={fieldErrors}
        />
      ) : null}

      {anlagen}

      <section key={`ergebnis-${bisher}`} className="card" aria-labelledby={`${formId}-ergebnis`}>
        <div className="card-header">
          <h2 id={`${formId}-ergebnis`} className="text-sm font-semibold text-primary">
            Ergebnis
          </h2>
        </div>
        <fieldset className="p-4 space-y-3">
          <legend className="sr-only">Ergebnis</legend>
          {OPTIONEN.map((o) => (
            <label
              key={o.wert}
              className="flex items-center gap-3 rounded border border-default p-3"
            >
              <span className={`kpi-chip ${o.ton}`}>
                <o.Icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <input
                type="radio"
                name="ergebnis"
                value={o.wert}
                form={f}
                defaultChecked={ergebnis === o.wert}
                disabled={!kannSenden}
              />
              <span className="text-sm">{o.text}</span>
            </label>
          ))}
          {kannSenden ? (
            <div>
              <label htmlFor={`${formId}-kommentar`} className="label-sm">
                Kommentar zu den Auffälligkeiten
              </label>
              <textarea
                {...TCMS_TEXT_ISOLIERT}
                id={`${formId}-kommentar`}
                className="input min-h-[5rem]"
                name="ergebnisKommentar"
                form={f}
                defaultValue={ergebnisKommentar ?? ''}
                maxLength={4000}
                {...fieldErrorProps('ergebnisKommentar', fieldErrors, {
                  prefix: formId,
                  describedBy: `${formId}-kommentar-hinweis`,
                })}
              />
              <FeldMeldung name="ergebnisKommentar" fieldErrors={fieldErrors} formId={formId} />
              <p id={`${formId}-kommentar-hinweis`} className="hint">
                Nur bei Auffälligkeiten erforderlich (mindestens {minBefund} Zeichen).
              </p>
            </div>
          ) : ergebnisKommentar ? (
            <p className="text-sm text-secondary whitespace-pre-wrap" {...TCMS_TEXT_ISOLIERT}>
              {ergebnisKommentar}
            </p>
          ) : null}
        </fieldset>
      </section>

      {fussleiste ? (
        <div className="space-y-2">
          <TcmsErgebnisMeldung ergebnis={antwort} titel="Nicht gespeichert." />
          <form id={formId} onSubmit={onSubmit} className="form-actions flex-wrap">
            <input type="hidden" name="bisher" value={bisher} />
            <button
              type="submit"
              name="absicht"
              value="speichern"
              className="btn-secondary"
              disabled={!kannSenden || laeuft}
              aria-busy={laeuft}
              aria-describedby={kannSenden ? undefined : `${formId}-sperre`}
            >
              <Save className="h-4 w-4" aria-hidden="true" /> Entwurf speichern
            </button>
            <button
              type="submit"
              name="absicht"
              value="einreichen"
              className="btn-primary"
              disabled={!kannSenden || laeuft}
              aria-busy={laeuft}
              aria-describedby={kannSenden ? undefined : `${formId}-sperre`}
            >
              <Send className="h-4 w-4" aria-hidden="true" /> {einreichenLabel}
            </button>
          </form>
          {!kannSenden && sperrGrund ? (
            <p id={`${formId}-sperre`} className="text-xs text-muted text-right">
              {sperrGrund}
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
