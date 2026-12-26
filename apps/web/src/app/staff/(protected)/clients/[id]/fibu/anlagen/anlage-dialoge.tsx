'use client';

// =============================================================================
// Abgang, Widerruf des Abgangs und Löschen eines Anlageguts (C2, C4)
// Fachkatalog: FIBU-DIENST-001 (Konsole); im Dienst FIBU-AFA-001,
// FIBU-PERIOD-LOCK-001 (ungeprüfte Entwürfe)
//
// Ein Abgang schreibt den Restbuchwert als Betriebsausgabe des Abgangsjahres in die
// EÜR; gebucht wird nur der Erlös. Der Tag hat keine Vorgabe: Er entscheidet über das
// Jahr. Berührt ein Schritt ein geprüftes Jahr, fragt `berichtigung.tsx` die
// Begründung der Leitung ab.
// =============================================================================

import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { ABGANG_ART, centAus, dezimalAus, kalendertag } from '@taxtronik/fibu-contract/anzeige';
import { Modal } from '@/components/ui/modal';
import { callAction } from '@/lib/call-action';
import type { ActionResult } from '@/server/actions/types';
import {
  anlageAbgangErfassenAction,
  anlageAbgangWiderrufenAction,
  anlageLoeschenAction,
} from '../_aktionen/anlagen';
import { ActionFeedback } from '../_components/feedback';
import { Feld, useFeldfehler, type FieldErrors } from '../_components/feld';
import { fibuHref } from '../_components/pfade';
import { useFibuAction } from '../_components/use-fibu-action';
import type { Anlagegut } from './anlage-angaben';
import { BerichtigungFeld, useBerichtigung, type Berichtigungsangabe } from './berichtigung';
import { anlageFehlerText, anlageFeldfehler, type AnlageVorgang } from './rueckmeldung';

interface Dialogangaben {
  clientId: string;
  anlage: Anlagegut;
  /** Berliner Kalendertag. */
  heute: string;
  leitung: boolean;
  onClose: () => void;
}

const bezeichnung = (anlage: Anlagegut) => `${anlage.inventoryNumber} ${anlage.name}`;

/** Dialog eines Vorgangs: Felder, Begründung einer Berichtigung, Rückmeldung und Knöpfe. */
function VorgangDialog({
  titel,
  vorgang,
  angaben: { anlage, leitung, onClose },
  knopf,
  erfolg,
  gefahr = false,
  neuLaden = true,
  pruefen,
  senden,
  nachErfolg,
  children,
}: {
  titel: string;
  vorgang: AnlageVorgang;
  angaben: Dialogangaben;
  knopf: string;
  erfolg: string;
  gefahr?: boolean;
  /** `false`: Der Schritt verlässt die Seite. */
  neuLaden?: boolean;
  /** Eingaben, die schon die Maske abweist. */
  pruefen?: (form: FormData) => FieldErrors;
  senden: (form: FormData, berichtigung: Berichtigungsangabe) => Promise<ActionResult>;
  nachErfolg: (ergebnis: ActionResult) => void;
  children: (feld: { prefix: string; fehler: FieldErrors }) => ReactNode;
}) {
  const prefix = useId();
  const { run, busy, feedback } = useFibuAction();
  const { fehler, setzen } = useFeldfehler();
  const berichtigung = useBerichtigung(leitung);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const unlesbar = pruefen?.(form) ?? {};
    setzen(unlesbar);
    if (Object.keys(unlesbar).length > 0) return;
    await run(() => senden(form, berichtigung.body), {
      ...berichtigung.anmeldung,
      success: erfolg,
      failure: anlageFehlerText(vorgang, leitung),
      onFailure: (result) => {
        setzen(anlageFeldfehler(result));
        berichtigung.pruefen(result);
      },
      onSuccess: (ergebnis) => {
        berichtigung.erledigt();
        nachErfolg(ergebnis);
      },
      refresh: neuLaden,
    });
  }

  return (
    <Modal title={titel} onClose={onClose} maxWidth="max-w-xl" closeDisabled={busy}>
      <form className="space-y-4" onSubmit={(event) => void submit(event)}>
        <h2 className="text-lg font-semibold text-primary">{titel}</h2>
        <p className="text-sm text-secondary">{bezeichnung(anlage)}</p>
        {children({ prefix, fehler })}
        <BerichtigungFeld prefix={prefix} berichtigung={berichtigung} fehler={fehler} />
        <ActionFeedback feedback={feedback} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button
            type="submit"
            className={gefahr ? 'btn-danger-outline' : 'btn-primary'}
            disabled={busy}
          >
            {busy ? 'Speichert…' : knopf}
          </button>
        </div>
      </form>
    </Modal>
  );
}

const wert = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

function BegruendungFeld({ prefix, fehler }: { prefix: string; fehler: FieldErrors }) {
  return (
    <Feld
      prefix={prefix}
      name="reason"
      label="Begründung"
      hinweis="Mindestens 10 Zeichen; sie wird protokolliert."
      fehler={fehler}
    >
      {(bezug) => (
        <textarea
          {...bezug}
          className="input mt-1"
          required
          minLength={10}
          maxLength={500}
          rows={3}
        />
      )}
    </Feld>
  );
}

function abgangsfehler(form: FormData): FieldErrors {
  const erloes = wert(form, 'proceeds');
  return erloes !== '' && centAus(erloes) === null
    ? { proceeds: ['Bitte einen Betrag mit höchstens zwei Nachkommastellen angeben.'] }
    : {};
}

export function AbgangDialog(angaben: Dialogangaben) {
  const { clientId, anlage, heute, onClose } = angaben;
  const sammelposten = anlage.method === 'POOL';
  return (
    <VorgangDialog
      titel="Abgang erfassen"
      vorgang="abgang"
      angaben={angaben}
      knopf="Abgang erfassen"
      erfolg={`Der Abgang von ${bezeichnung(anlage)} ist erfasst.`}
      pruefen={abgangsfehler}
      senden={(form, berichtigung) => {
        const erloes = centAus(wert(form, 'proceeds'));
        const body = {
          disposedOn: wert(form, 'disposedOn'),
          kind: wert(form, 'kind'),
          ...(erloes === null ? {} : { proceeds: dezimalAus(erloes) }),
          evidence: wert(form, 'evidence'),
          ...berichtigung,
        };
        return callAction(() =>
          anlageAbgangErfassenAction(clientId, { anlageId: anlage.id, body }),
        );
      }}
      nachErfolg={onClose}
    >
      {({ prefix, fehler }) => (
        <>
          <p className="alert-info-sm" role="note">
            {sammelposten
              ? 'Der Abgang ändert die AfA des Sammelpostens nicht.'
              : 'Die AfA endet mit dem Monat des Abgangs. Der Restbuchwert wird im Jahr des Abgangs Betriebsausgabe; Sie buchen ihn nicht.'}{' '}
            Einen Erlös buchen Sie gesondert als Einnahme.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Feld prefix={prefix} name="disposedOn" label="Tag des Abgangs" fehler={fehler}>
              {(bezug) => (
                <input
                  {...bezug}
                  type="date"
                  className="input mt-1"
                  required
                  min={anlage.acquisitionDate}
                  max={heute}
                />
              )}
            </Feld>
            <Feld prefix={prefix} name="kind" label="Art des Abgangs" fehler={fehler}>
              {(bezug) => (
                <select {...bezug} className="input mt-1" required defaultValue="">
                  <option value="">bitte wählen</option>
                  {Object.entries(ABGANG_ART).map(([art, name]) => (
                    <option key={art} value={art}>
                      {name}
                    </option>
                  ))}
                </select>
              )}
            </Feld>
          </div>
          <Feld
            prefix={prefix}
            name="proceeds"
            label="Erlös ohne Umsatzsteuer (EUR, optional)"
            hinweis="Nur nachrichtlich; die Buchung der Einnahme entsteht hier nicht."
            fehler={fehler}
          >
            {(bezug) => (
              <input
                {...bezug}
                className="input mt-1 tabular-nums"
                inputMode="decimal"
                autoComplete="off"
                maxLength={40}
              />
            )}
          </Feld>
          <Feld
            prefix={prefix}
            name="evidence"
            label="Nachweis"
            hinweis="Zum Beispiel Kaufvertrag, Rechnung oder Entsorgungsbeleg."
            fehler={fehler}
          >
            {(bezug) => (
              <textarea
                {...bezug}
                className="input mt-1"
                required
                minLength={3}
                maxLength={1000}
                rows={2}
              />
            )}
          </Feld>
        </>
      )}
    </VorgangDialog>
  );
}

export function WiderrufDialog(angaben: Dialogangaben) {
  const { clientId, anlage, onClose } = angaben;
  return (
    <VorgangDialog
      titel="Abgang widerrufen"
      vorgang="widerruf"
      angaben={angaben}
      knopf="Abgang widerrufen"
      erfolg={`Der Abgang von ${bezeichnung(anlage)} ist widerrufen. AfA-Plan und Restbuchwert gelten wieder wie vorher.`}
      senden={(form, berichtigung) =>
        callAction(() =>
          anlageAbgangWiderrufenAction(clientId, {
            anlageId: anlage.id,
            body: { reason: wert(form, 'reason'), ...berichtigung },
          }),
        )
      }
      nachErfolg={onClose}
    >
      {({ prefix, fehler }) => (
        <>
          <p className="text-sm text-secondary">
            Für einen irrtümlich erfassten Abgang (hier zum {kalendertag(anlage.disposedAt)}).
            AfA-Plan und Restbuchwert gelten danach wieder wie vorher; Abgang und Widerruf bleiben
            nachweisbar.
          </p>
          <p className="alert-warning" role="note">
            Haben Sie den Erlös schon als Einnahme gebucht, stornieren Sie diese Buchung gesondert.
          </p>
          <BegruendungFeld prefix={prefix} fehler={fehler} />
        </>
      )}
    </VorgangDialog>
  );
}

export function LoeschenDialog(angaben: Dialogangaben) {
  const router = useRouter();
  const { clientId, anlage } = angaben;
  return (
    <VorgangDialog
      titel="Anlagegut löschen"
      vorgang="loeschen"
      angaben={angaben}
      knopf="Anlagegut löschen"
      gefahr
      erfolg={`${bezeichnung(anlage)} ist nicht mehr im Bestand.`}
      // Ohne Buchungen gibt es diese Seite danach nicht mehr; die Liste bestätigt den Ausgang.
      neuLaden={false}
      senden={(form, berichtigung) =>
        callAction(() =>
          anlageLoeschenAction(clientId, {
            anlageId: anlage.id,
            body: { reason: wert(form, 'reason'), ...berichtigung },
          }),
        )
      }
      nachErfolg={(ergebnis) => {
        const stillgelegt = 'outcome' in ergebnis && ergebnis.outcome === 'RETIRED';
        router.push(fibuHref(clientId, `anlagen?${stillgelegt ? 'stillgelegt' : 'entfernt'}=1`));
      }}
    >
      {({ prefix, fehler }) => (
        <>
          <p className="text-sm text-secondary">
            Nur für ein irrtümlich erfasstes Anlagegut. Sein AfA-Plan entfällt. Das geht, solange
            keine Buchung es nennt oder alle diese Buchungen storniert sind; dann bleibt es als
            stillgelegt in der Liste.
          </p>
          <p className="alert-warning" role="note">
            Löschen lässt sich nicht zurücknehmen. Ist das Anlagegut verkauft, entsorgt oder
            entnommen, erfassen Sie stattdessen den Abgang.
          </p>
          <BegruendungFeld prefix={prefix} fehler={fehler} />
        </>
      )}
    </VorgangDialog>
  );
}

type Dialogart = 'abgang' | 'widerruf' | 'loeschen';
const DIALOGE = { abgang: AbgangDialog, widerruf: WiderrufDialog, loeschen: LoeschenDialog };

/** Schritte am Anlagegut; angeboten wird nur, was fibu im jetzigen Stand annimmt. */
export function AnlageAktionen(angaben: Omit<Dialogangaben, 'onClose'>) {
  const [offen, setOffen] = useState<Dialogart | null>(null);
  const { anlage } = angaben;
  if (anlage.retiredAt !== null) return null;
  const Dialog = offen === null ? null : DIALOGE[offen];
  const knoepfe: readonly { art: Dialogart; text: string }[] =
    anlage.disposal === null
      ? [
          // Mit offener Prüfpflicht lehnt fibu den Abgang ab.
          ...(anlage.eligibilityReviewRequired
            ? []
            : [{ art: 'abgang' as const, text: 'Abgang erfassen' }]),
          { art: 'loeschen', text: 'Löschen' },
        ]
      : [{ art: 'widerruf', text: 'Abgang widerrufen' }];
  return (
    <>
      {knoepfe.map(({ art, text }) => (
        <button key={art} type="button" className="btn-secondary" onClick={() => setOffen(art)}>
          {text}
        </button>
      ))}
      {Dialog ? <Dialog {...angaben} onClose={() => setOffen(null)} /> : null}
    </>
  );
}
