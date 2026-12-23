'use client';

// =============================================================================
// Umsatzsteuerjahr anlegen und ändern
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-USTVA-001,
// FIBU-UNIT-001 (ungeprüfte Entwürfe)
//
// Das Umsatzsteuerjahr gilt je Kalenderjahr für alle Betriebe. Ist das gewählte
// Jahr schon eingestellt, zeigt das Formular seine Angaben, auch nach dem Wechsel
// des Jahres; eine Änderung fragt vor dem Speichern nach (FP-A9-06). Für ein neues
// Jahr ist der Voranmeldungszeitraum ausdrücklich zu wählen.
//
// Monatszahler mit Dauerfristverlängerung leisten eine Sondervorauszahlung. Fehlen
// die Voranmeldungen des Vorjahres, rechnet fibu sie nur mit einer erfassten
// Vorjahressumme samt Begründung (FP-A9-05). Entfällt die Voraussetzung, entfernt
// das Speichern eine erfasste Summe. Hinweise des Dienstes zu vorhandenen Entwürfen
// stehen in der Rückmeldung.
// =============================================================================

import { useId, useState, type FormEvent } from 'react';
import { Betragsfeld } from '@/components/ui/betragsfeld';
import { confirmDialog } from '@/components/ui/modal';
import { alsEingabe, leseZahl } from '@/lib/betrag';
import { umsatzsteuerjahrSetzenAction } from '../_aktionen/einrichtung';
import { ActionFeedback } from './feedback';
import { fibuHref } from './pfade';
import {
  mitSondervorauszahlung,
  umsatzsteuerjahrText,
  type Umsatzsteuerjahr,
} from './umsatzsteuerjahr';
import { useFibuAction } from './use-fibu-action';

interface Eingabe {
  readonly filingMode: string;
  readonly durationExtension: boolean;
  readonly summe: string;
  readonly begruendung: string;
}

function eingabeZu(jahr: Umsatzsteuerjahr | undefined): Eingabe {
  const summe = jahr?.specialPrepaymentBase;
  return {
    filingMode: jahr?.filingMode ?? '',
    durationExtension: jahr?.durationExtension ?? false,
    summe: summe ? alsEingabe(Number(summe)) : '',
    begruendung: jahr?.specialPrepaymentBaseNote ?? '',
  };
}

/** Erfasste Vorjahressumme; `null` ohne Angabe. Unlesbares hält schon das Feld auf. */
function summeAus(eingabe: Eingabe): { amount: string; note: string } | null {
  if (!mitSondervorauszahlung(eingabe)) return null;
  const betrag = leseZahl(eingabe.summe);
  return typeof betrag === 'number'
    ? { amount: betrag.toFixed(2), note: eingabe.begruendung.trim() }
    : null;
}

/** Angaben für fibu. Ohne `specialPrepaymentBase` bliebe eine erfasste Summe stehen. */
function angabenAus(eingabe: Eingabe, vorhanden: Umsatzsteuerjahr | undefined) {
  const summe = summeAus(eingabe);
  return {
    filingMode: eingabe.filingMode,
    durationExtension: eingabe.durationExtension,
    ...(summe !== null || vorhanden?.specialPrepaymentBase ? { specialPrepaymentBase: summe } : {}),
  };
}

function nachfrage(vorhanden: Umsatzsteuerjahr, eingabe: Eingabe): string | null {
  const summe = summeAus(eingabe);
  const neu = umsatzsteuerjahrText({
    filingMode: eingabe.filingMode,
    durationExtension: eingabe.durationExtension,
    specialPrepaymentBase: summe?.amount,
  });
  const bisher = umsatzsteuerjahrText(vorhanden);
  const begruendung = vorhanden.specialPrepaymentBaseNote ?? '';
  if (neu === bisher && (summe?.note ?? '') === begruendung) return null;
  if (neu === bisher) {
    return `Die Begründung der Vorjahressumme ${vorhanden.year} ändern?`;
  }
  return `Umsatzsteuerjahr ${vorhanden.year} ändern? Bisher: ${bisher}. Neu: ${neu}. Die Fristen und die Liste der Voranmeldungen richten sich danach; vorhandene Entwürfe bleiben gespeichert.`;
}

function Vorjahressumme({
  id,
  jahr,
  eingabe,
  aendern,
}: {
  id: string;
  jahr: number;
  eingabe: Eingabe;
  aendern: (teil: Partial<Eingabe>) => void;
}) {
  const erfasst = eingabe.summe.trim() !== '' || eingabe.begruendung.trim() !== '';
  const vorjahr = Number.isInteger(jahr) && jahr > 0 ? String(jahr - 1) : 'des Vorjahres';
  return (
    <fieldset className="grid w-full gap-3 sm:grid-cols-2" aria-describedby={`${id}-summe-hinweis`}>
      <legend className="text-sm font-semibold text-primary">Sondervorauszahlung</legend>
      <p id={`${id}-summe-hinweis`} className="text-xs text-secondary sm:col-span-2">
        Grundlage sind die Voranmeldungen {vorjahr}. Fehlen sie ganz oder teilweise, etwa bei
        Gründung, im Rumpfjahr oder weil sie außerhalb der Konsole entstanden sind, braucht die
        Sondervorauszahlung die Summe der Vorauszahlungen mit Begründung (§ 47 Abs. 2 und 3 UStDV).
        Eine erfasste Summe geht den Voranmeldungen vor.
      </p>
      <div>
        <label className="label" htmlFor={`${id}-summe`}>
          Vorjahressumme der Vorauszahlungen
        </label>
        <Betragsfeld
          id={`${id}-summe`}
          name="specialPrepaymentBase"
          className="input mt-1 tabular-nums"
          einheit="€"
          required={erfasst}
          value={eingabe.summe}
          onChange={(summe) => aendern({ summe })}
        />
      </div>
      <label className="label" htmlFor={`${id}-begruendung`}>
        Begründung der Vorjahressumme
        <input
          id={`${id}-begruendung`}
          name="specialPrepaymentBaseNote"
          className="input mt-1"
          minLength={10}
          maxLength={2000}
          required={erfasst}
          value={eingabe.begruendung}
          onChange={(event) => aendern({ begruendung: event.target.value })}
        />
      </label>
    </fieldset>
  );
}

export function VatYearForm({
  clientId,
  defaultYear,
  jahre,
  festesJahr = false,
  onGespeichert,
}: {
  clientId: string;
  defaultYear: number;
  /** Vorhandene Umsatzsteuerjahre; bei Monatszahlern mit Dauerfrist samt Vorjahressumme. */
  jahre: readonly Umsatzsteuerjahr[];
  /** Das Jahr steht fest, etwa nach dem Anlegen seines Wirtschaftsjahres. */
  festesJahr?: boolean;
  onGespeichert?: (jahr: number) => void;
}) {
  const id = useId();
  const { run, busy, feedback } = useFibuAction();
  const vorhandenesJahr = (wert: string) => jahre.find((jahr) => jahr.year === Number(wert));
  const [jahr, setJahr] = useState(String(defaultYear));
  const [eingabe, setEingabe] = useState(() => eingabeZu(vorhandenesJahr(String(defaultYear))));
  const vorhanden = vorhandenesJahr(jahr);
  const aendern = (teil: Partial<Eingabe>) => setEingabe((bisher) => ({ ...bisher, ...teil }));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const frage = vorhanden ? nachfrage(vorhanden, eingabe) : null;
    if (
      frage !== null &&
      !(await confirmDialog(frage, {
        title: 'Umsatzsteuerjahr ändern',
        confirmLabel: 'Ändern',
      }))
    ) {
      return;
    }
    await run(
      () =>
        umsatzsteuerjahrSetzenAction(clientId, { jahr, angaben: angabenAus(eingabe, vorhanden) }),
      {
        success: (ergebnis) => {
          const hinweise = ('warnings' in ergebnis ? ergebnis.warnings : undefined) ?? [];
          const gespeichert = `Umsatzsteuerjahr ${jahr} gespeichert.`;
          if (hinweise.length === 0) return gespeichert;
          return {
            tone: 'warning',
            text: [gespeichert, ...hinweise].join('\n'),
            links: [
              {
                label: `Zu den Voranmeldungen ${jahr}`,
                href: fibuHref(clientId, `steuern?year=${jahr}`),
              },
            ],
          };
        },
        onSuccess: () => onGespeichert?.(Number(jahr)),
      },
    );
  }

  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => void submit(event)}>
      <label className="label" htmlFor={`${id}-year`}>
        Kalenderjahr
        <input
          id={`${id}-year`}
          name="year"
          type="number"
          min={2000}
          max={2100}
          required
          readOnly={festesJahr}
          className="input mt-1 block w-28"
          value={jahr}
          onChange={(event) => {
            setJahr(event.target.value);
            setEingabe(eingabeZu(vorhandenesJahr(event.target.value)));
          }}
        />
      </label>
      <label className="label" htmlFor={`${id}-mode`}>
        Voranmeldungszeitraum
        <select
          id={`${id}-mode`}
          name="filingMode"
          className="input mt-1"
          required
          value={eingabe.filingMode}
          onChange={(event) => aendern({ filingMode: event.target.value })}
        >
          <option value="">bitte wählen</option>
          <option value="ANNUAL">Nur Jahreserklärung</option>
          <option value="QUARTERLY">Vierteljährlich</option>
          <option value="MONTHLY">Monatlich</option>
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm text-secondary">
        <input
          type="checkbox"
          name="durationExtension"
          checked={eingabe.durationExtension}
          onChange={(event) => aendern({ durationExtension: event.target.checked })}
        />
        Dauerfristverlängerung
      </label>
      {mitSondervorauszahlung(eingabe) ? (
        <Vorjahressumme id={id} jahr={Number(jahr)} eingabe={eingabe} aendern={aendern} />
      ) : null}
      <button type="submit" className="btn-secondary" disabled={busy}>
        {vorhanden ? 'Ändern' : 'Speichern'}
      </button>
      <div className="w-full">
        <ActionFeedback feedback={feedback} />
      </div>
    </form>
  );
}
