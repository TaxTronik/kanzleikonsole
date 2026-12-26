'use client';

// =============================================================================
// Offene AfA-Zeilen eines Wirtschaftsjahres buchen (C3)
// Fachkatalog: im Dienst FIBU-AFA-001, FIBU-POST-BALANCE-001, FIBU-EUER-001
// (ungeprüfte Entwürfe)
//
// Eine Buchung verknüpft die Zeilen des Plans und lautet genau auf ihre Summe: AfA-Konto
// im Soll, Anlagekonto im Haben, unbar. Vorbelegt sind die Konten, die fibu am Anlagegut
// nennt (`depreciationAccountCode`, `assetAccountCode`); ohne Angabe wählt die Person sie,
// die Seite rät keines. Für die EÜR zählt der Plan, ob gebucht oder nicht. Vorbelegt sind
// außerdem das älteste offene Jahr und der letzte offene Monat bis heute (Berliner Tag).
// =============================================================================

import { useId, useState, type FormEvent } from 'react';
import { betrag, kalendertag } from '@taxtronik/fibu-contract/anzeige';
import { buchungErfassenAction } from '../_aktionen/buchen';
import { ActionFeedback } from '../_components/feedback';
import { Feld, feldfehlerVon, useFeldfehler, type FieldErrors } from '../_components/feld';
import type { FibuFeedback } from '../_components/feedback-store';
import { fibuHref } from '../_components/pfade';
import { useFibuAction } from '../_components/use-fibu-action';
import { afaFehlerText, gebuchtMeldung } from '../buchungen/[batchId]/_workbench/rueckmeldung';
import {
  afaBuchungBody,
  buchungstag,
  monatsende,
  monatText,
  summeDer,
  vorgabeBisMonat,
  type BuchbaresJahr,
} from './afa-plan';
import type { Anlagegut } from './anlage-angaben';

export interface Konto {
  readonly code: string;
  readonly name: string;
}

/** Entwurf, in den die Buchung passt. */
export interface Entwurf {
  readonly id: string;
  readonly label: string;
  readonly periodFrom: string | null;
  readonly periodTo: string | null;
}

/** Auswahl zu einem Wirtschaftsjahr; Konten gelten je Jahr. */
export interface Jahresauswahl {
  readonly jahr: BuchbaresJahr;
  readonly anlagekonten: readonly Konto[];
  readonly aufwandskonten: readonly Konto[];
  readonly entwuerfe: readonly Entwurf[];
}

const NEUER_STAPEL = 'neu';
/** Reihenfolge der Auswahl, keine fachliche Zuordnung: Konten mit „Abschreibung“ im Namen zuerst. */
const ABSCHREIBUNG = /abschreib|sofortabzug|sammelposten|abnutzung/i;

const passtInEntwurf = ({ periodFrom, periodTo }: Entwurf, tag: string): boolean =>
  (periodFrom === null || periodFrom <= tag) && (periodTo === null || tag <= periodTo);

function KontoOptionen({ konten }: { konten: readonly Konto[] }) {
  return konten.map((konto) => (
    <option key={konto.code} value={konto.code}>
      {konto.code} {konto.name}
    </option>
  ));
}

function Aufwandskonten({ konten }: { konten: readonly Konto[] }) {
  const zuerst = konten.filter((konto) => ABSCHREIBUNG.test(konto.name));
  const andere = konten.filter((konto) => !ABSCHREIBUNG.test(konto.name));
  return (
    <>
      <option value="">bitte wählen</option>
      <optgroup label="Abschreibungen">
        <KontoOptionen konten={zuerst} />
      </optgroup>
      <optgroup label="Andere Aufwandskonten">
        <KontoOptionen konten={andere} />
      </optgroup>
    </>
  );
}

/** Konto des Dienstes als Vorgabe, sofern es im gewählten Jahr zur Auswahl steht. */
const vorgabe = (konten: readonly Konto[], code: string | null): string =>
  konten.some((konto) => konto.code === code) ? (code ?? '') : '';

function Kontowahl({
  prefix,
  anlage,
  auswahl,
  fehler,
}: {
  prefix: string;
  anlage: Anlagegut;
  auswahl: Jahresauswahl;
  fehler: FieldErrors;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Feld prefix={prefix} name="lines.0.accountCode" label="AfA-Konto (Soll)" fehler={fehler}>
        {(bezug) => (
          <select
            {...bezug}
            className="input mt-1"
            required
            defaultValue={vorgabe(auswahl.aufwandskonten, anlage.depreciationAccountCode)}
          >
            <Aufwandskonten konten={auswahl.aufwandskonten} />
          </select>
        )}
      </Feld>
      <Feld
        prefix={prefix}
        name="lines.1.accountCode"
        label="Anlagekonto (Haben)"
        hinweis="Dasselbe Konto, auf dem die Anschaffung gebucht ist."
        fehler={fehler}
      >
        {(bezug) => (
          <select
            {...bezug}
            className="input mt-1"
            required
            defaultValue={vorgabe(auswahl.anlagekonten, anlage.assetAccountCode)}
          >
            <option value="">bitte wählen</option>
            <KontoOptionen konten={auswahl.anlagekonten} />
          </select>
        )}
      </Feld>
    </div>
  );
}

/** Buchung eines Jahres; `key` am Jahr und am Monat stellt die Vorgaben neu ein. */
function BuchungForm({
  clientId,
  anlage,
  auswahl,
  bis,
}: {
  clientId: string;
  anlage: Anlagegut;
  auswahl: Jahresauswahl;
  /** Letzter Tag des letzten Monats der Buchung. */
  bis: string;
}) {
  const prefix = useId();
  const { run, busy, feedback } = useFibuAction({ slot: 'fibu-afa-buchen' });
  const { fehler, setzen, leeren } = useFeldfehler();
  const { jahr, offen } = auswahl.jahr;
  const zeilen = offen.filter((zeile) => monatsende(zeile) <= bis);
  const stapelname = `AfA ${String(jahr.year)}`;
  const vorgabeTag = buchungstag(bis, jahr);
  const [tag, setTag] = useState(vorgabeTag);
  const entwuerfe = auswahl.entwuerfe.filter((entwurf) => passtInEntwurf(entwurf, tag));
  const [stapel, setStapel] = useState(
    () => entwuerfe.find((entwurf) => entwurf.label === stapelname)?.id ?? NEUER_STAPEL,
  );
  // Ein Entwurf, dessen Zeitraum nicht mehr zum Buchungsdatum passt, fällt aus der Auswahl.
  const gewaehlt = entwuerfe.some((entwurf) => entwurf.id === stapel) ? stapel : NEUER_STAPEL;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    leeren();
    const form = new FormData(event.currentTarget);
    const wert = (name: string) => String(form.get(name) ?? '').trim();
    const body = afaBuchungBody({
      businessUnitId: anlage.businessUnitId,
      assetId: anlage.id,
      zeilen,
      afaKonto: wert('lines.0.accountCode'),
      anlagekonto: wert('lines.1.accountCode'),
      reference: wert('reference'),
      postingDate: tag,
      description: wert('description'),
      ziel: gewaehlt === NEUER_STAPEL ? { label: stapelname } : { batchId: gewaehlt },
    });
    await run(() => buchungErfassenAction(clientId, body), {
      success: (result): FibuFeedback => ({
        ...gebuchtMeldung(
          'Die AfA ist als Entwurf gebucht. Schreiben Sie den Stapel fest, wenn er vollständig ist.',
          result.ok ? result : {},
        ),
        links: result.ok
          ? [
              {
                label: 'Stapel öffnen',
                href: fibuHref(clientId, `buchungen/${result.batchId}`),
              },
            ]
          : [],
      }),
      failure: afaFehlerText,
      onFailure: (result) => setzen(feldfehlerVon(result)),
    });
  }

  return (
    <form className="space-y-3" onSubmit={(event) => void submit(event)}>
      <p className="alert-info-sm" role="status">
        {zeilen.length === 1 ? 'Eine AfA-Zeile' : `${String(zeilen.length)} AfA-Zeilen`} (
        {monatText(zeilen[0]!)}
        {zeilen.length > 1 ? ` bis ${monatText(zeilen.at(-1)!)}` : ''}), zusammen{' '}
        <strong>{betrag(summeDer(zeilen))}</strong>
      </p>
      <Kontowahl prefix={prefix} anlage={anlage} auswahl={auswahl} fehler={fehler} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Feld
          prefix={prefix}
          name="postingDate"
          label="Buchungsdatum"
          hinweis={`Vom ${kalendertag(jahr.startsOn)} bis ${kalendertag(jahr.endsOn)}.`}
          fehler={fehler}
        >
          {(bezug) => (
            <input
              {...bezug}
              type="date"
              className="input mt-1"
              required
              min={jahr.startsOn}
              max={jahr.endsOn}
              value={tag}
              onChange={(event) => setTag(event.target.value)}
            />
          )}
        </Feld>
        <Feld prefix={prefix} name="reference" label="Belegnummer" fehler={fehler}>
          {(bezug) => (
            <input
              {...bezug}
              className="input mt-1 font-mono"
              required
              maxLength={100}
              autoComplete="off"
              defaultValue={`AfA-${anlage.inventoryNumber}-${bis.slice(0, 7)}`.slice(0, 100)}
            />
          )}
        </Feld>
        <Feld prefix={prefix} name="target" label="Stapel" fehler={fehler}>
          {(bezug) => (
            <select
              {...bezug}
              className="input mt-1"
              value={gewaehlt}
              onChange={(event) => setStapel(event.target.value)}
            >
              <option value={NEUER_STAPEL}>neuer Stapel „{stapelname}“</option>
              {entwuerfe.map((entwurf) => (
                <option key={entwurf.id} value={entwurf.id}>
                  Entwurf „{entwurf.label}“
                </option>
              ))}
            </select>
          )}
        </Feld>
      </div>
      <Feld prefix={prefix} name="description" label="Buchungstext" fehler={fehler}>
        {(bezug) => (
          <input
            {...bezug}
            className="input mt-1"
            required
            minLength={3}
            maxLength={500}
            defaultValue={`AfA ${anlage.inventoryNumber} ${anlage.name}`}
          />
        )}
      </Feld>
      <ActionFeedback feedback={feedback} />
      <button type="submit" className="btn-primary" disabled={busy}>
        {busy ? 'Bucht…' : 'AfA buchen'}
      </button>
    </form>
  );
}

export function AfaBuchen({
  clientId,
  anlage,
  jahre,
  heute,
}: {
  clientId: string;
  anlage: Anlagegut;
  /** Mindestens eines; älteste zuerst. */
  jahre: readonly Jahresauswahl[];
  /** Berliner Kalendertag. */
  heute: string;
}) {
  const id = useId();
  const [jahrId, setJahrId] = useState('');
  const [bisWahl, setBisWahl] = useState('');
  const auswahl = jahre.find((eintrag) => eintrag.jahr.schluessel === jahrId) ?? jahre[0]!;
  const { offen } = auswahl.jahr;
  // Nach einer Buchung sind Monate weggefallen: Dann gilt wieder die Vorgabe.
  const bis = offen.some((zeile) => monatsende(zeile) === bisWahl)
    ? bisWahl
    : vorgabeBisMonat(offen, heute);
  return (
    <section className="card space-y-3 p-4 sm:p-6" aria-labelledby={`${id}-titel`}>
      <h2 id={`${id}-titel`} className="text-base font-semibold text-primary">
        AfA buchen
      </h2>
      <p className="text-xs text-muted">
        Die EÜR rechnet mit dem AfA-Plan, auch ohne diese Buchung. Gebucht erscheint die AfA auf den
        Konten.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="label" htmlFor={`${id}-jahr`}>
          Wirtschaftsjahr
          <select
            id={`${id}-jahr`}
            className="input mt-1"
            value={auswahl.jahr.schluessel}
            onChange={(event) => {
              setJahrId(event.target.value);
              setBisWahl('');
            }}
          >
            {jahre.map(({ jahr }) => (
              <option key={jahr.schluessel} value={jahr.schluessel}>
                {jahr.titel}
              </option>
            ))}
          </select>
        </label>
        <label className="label" htmlFor={`${id}-bis`}>
          Offene AfA bis einschließlich
          <select
            id={`${id}-bis`}
            className="input mt-1"
            value={bis}
            onChange={(event) => setBisWahl(event.target.value)}
          >
            {offen.map((zeile) => (
              <option key={zeile.id} value={monatsende(zeile)}>
                {monatText(zeile)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <BuchungForm
        key={`${auswahl.jahr.schluessel}:${bis}`}
        clientId={clientId}
        anlage={anlage}
        auswahl={auswahl}
        bis={bis}
      />
    </section>
  );
}
