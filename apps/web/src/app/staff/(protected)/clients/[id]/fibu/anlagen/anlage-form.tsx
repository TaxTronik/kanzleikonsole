'use client';

// =============================================================================
// Anlagegut anlegen und ändern (C2, C4, ADR 0016)
// Fachkatalog: FIBU-DIENST-001 (Konsole); im Dienst FIBU-AFA-001,
// FIBU-PERIOD-LOCK-001 (ungeprüfte Entwürfe)
//
// Methode, Beweglichkeit und selbständige Nutzbarkeit sind fachliche Angaben: Die
// Maske schlägt nichts vor und verlangt eine Antwort, auch „noch nicht geklärt“.
// Dann ist das Anlagegut prüfpflichtig. Grenzen und Höchstsätze prüft fibu; die Maske
// nennt nur, was eine Methode voraussetzt. Beim Ändern gehen alle gespeicherten
// Angaben wieder mit (`anlage-angaben.ts`).
// =============================================================================

import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { DIGITALE_KATEGORIE } from '@taxtronik/fibu-contract/anzeige';
import { callAction } from '@/lib/call-action';
import type { ActionResult } from '@/server/actions/types';
import type { FibuFehlschlag } from '@/server/fibu/zustand';
import { anlageAendernAction, anlageAnlegenAction } from '../_aktionen/anlagen';
import { ActionFeedback } from '../_components/feedback';
import { Feld, useFeldfehler, type Feldbezug, type FieldErrors } from '../_components/feld';
import { fibuHref } from '../_components/pfade';
import { useUngespeichert } from '../_components/ungespeichert';
import { useFibuAction } from '../_components/use-fibu-action';
import { DocumentPicker } from '../buchungen/[batchId]/_workbench/document-picker';
import type { Belegtitel, ZuordenbarerBeleg } from '../buchungen/[batchId]/_workbench/typen';
import {
  anlageBody,
  eingabeAus,
  eingabefehler,
  leereAnlage,
  METHODEN,
  methodeText,
  mitMethode,
  standDer,
  type AnlageEingabe,
  type Anlagegut,
  type Auskunft,
} from './anlage-angaben';
import { BerichtigungFeld, useBerichtigung } from './berichtigung';
import { anlageFehlerText, anlageFeldfehler } from './rueckmeldung';

export interface Betriebswahl {
  readonly id: string;
  readonly name: string;
}

/** Belege, die sich als Ursprungsbeleg eignen; `null`: Die Liste war nicht zu laden. */
export interface Belegvorrat {
  readonly documents: readonly ZuordenbarerBeleg[];
  readonly total: number;
  readonly titel: Belegtitel;
}

interface Abschnittsangaben {
  prefix: string;
  eingabe: AnlageEingabe;
  fehler: FieldErrors;
  aendern: (angaben: Partial<AnlageEingabe>) => void;
}

/** Was die gewählte Methode voraussetzt und wie sie rechnet. */
const METHODE_HINWEIS: Readonly<Record<string, string>> = {
  LINEAR: 'Gleiche Beträge je Monat über die Nutzungsdauer, ab dem Monat der Anschaffung.',
  DEGRESSIVE:
    'Nur für bewegliche Anlagegüter und nur, wenn das Wirtschaftsjahr des Betriebs das Kalenderjahr ist. Zeitraum und Höchstsatz werden beim Speichern geprüft.',
  GWG_IMMEDIATE:
    'Voller Abzug im Monat der Anschaffung. Nur für bewegliche, selbständig nutzbare Anlagegüter mit Anschaffungskosten bis 800 Euro.',
  POOL: 'Gemeinsame AfA über fünf Jahre. Nur für bewegliche, selbständig nutzbare Anlagegüter und nur, wenn das Wirtschaftsjahr das Kalenderjahr ist. Die Wahl gilt je Betrieb und Anschaffungsjahr für alle Anlagegüter in der Betragsgrenze.',
  DIGITAL_ONE_YEAR:
    'Voller Abzug im Monat der Anschaffung bei einer Nutzungsdauer von zwölf Monaten.',
};

const NACHWEIS_HINWEIS =
  'Woraus sich Nutzungsdauer und Eigenschaften ergeben, zum Beispiel die Zeile der AfA-Tabelle.';

function Abschnitt({ titel, children }: { titel: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0 space-y-3">
      <legend className="text-base font-semibold text-primary">{titel}</legend>
      {children}
    </fieldset>
  );
}

const RASTER = 'grid gap-3 sm:grid-cols-2 lg:grid-cols-3';

/** Dezimaleingabe als Text: „1.234,50“ liest der Browser in einem Zahlenfeld falsch. */
function Dezimalfeld({
  bezug,
  wert,
  onChange,
}: {
  bezug: Feldbezug;
  wert: string;
  onChange: (wert: string) => void;
}) {
  return (
    <input
      {...bezug}
      className="input mt-1 tabular-nums"
      inputMode="decimal"
      autoComplete="off"
      required
      maxLength={40}
      value={wert}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function Bezeichnung({
  prefix,
  eingabe,
  fehler,
  aendern,
  betriebe,
}: Abschnittsangaben & { betriebe: readonly Betriebswahl[] | null }) {
  return (
    <Abschnitt titel="Anlagegut">
      <div className={RASTER}>
        {betriebe ? (
          <Feld prefix={prefix} name="businessUnitId" label="Betrieb" fehler={fehler}>
            {(bezug) => (
              <select
                {...bezug}
                className="input mt-1"
                required
                value={eingabe.businessUnitId}
                onChange={(event) => aendern({ businessUnitId: event.target.value })}
              >
                <option value="">bitte wählen</option>
                {betriebe.map((betrieb) => (
                  <option key={betrieb.id} value={betrieb.id}>
                    {betrieb.name}
                  </option>
                ))}
              </select>
            )}
          </Feld>
        ) : null}
        <Feld prefix={prefix} name="inventoryNumber" label="Inventarnummer" fehler={fehler}>
          {(bezug) => (
            <input
              {...bezug}
              className="input mt-1 font-mono"
              required
              maxLength={80}
              autoComplete="off"
              value={eingabe.inventoryNumber}
              onChange={(event) => aendern({ inventoryNumber: event.target.value })}
            />
          )}
        </Feld>
        <Feld prefix={prefix} name="name" label="Bezeichnung" fehler={fehler}>
          {(bezug) => (
            <input
              {...bezug}
              className="input mt-1"
              required
              minLength={2}
              maxLength={200}
              autoComplete="off"
              value={eingabe.name}
              onChange={(event) => aendern({ name: event.target.value })}
            />
          )}
        </Feld>
      </div>
    </Abschnitt>
  );
}

function Anschaffung({
  prefix,
  eingabe,
  fehler,
  aendern,
  heute,
}: Abschnittsangaben & { heute: string }) {
  return (
    <Abschnitt titel="Anschaffung">
      <div className={RASTER}>
        <Feld
          prefix={prefix}
          name="acquisitionDate"
          label="Anschaffung am"
          hinweis="Tag der Lieferung. Mit ihm beginnt die AfA."
          fehler={fehler}
        >
          {(bezug) => (
            <input
              {...bezug}
              type="date"
              className="input mt-1"
              required
              max={heute}
              value={eingabe.acquisitionDate}
              onChange={(event) => aendern({ acquisitionDate: event.target.value })}
            />
          )}
        </Feld>
        <Feld
          prefix={prefix}
          name="serviceStartDate"
          label="Inbetriebnahme (optional)"
          hinweis="Nur nachrichtlich. Leer: Tag der Anschaffung."
          fehler={fehler}
        >
          {(bezug) => (
            <input
              {...bezug}
              type="date"
              className="input mt-1"
              min={eingabe.acquisitionDate || undefined}
              value={eingabe.serviceStartDate}
              onChange={(event) => aendern({ serviceStartDate: event.target.value })}
            />
          )}
        </Feld>
        <Feld
          prefix={prefix}
          name="acquisitionCost"
          label="Anschaffungskosten (EUR)"
          hinweis="Mehr als diesen Betrag nimmt das Anlagekonto für dieses Anlagegut nicht auf."
          fehler={fehler}
        >
          {(bezug) => (
            <Dezimalfeld
              bezug={bezug}
              wert={eingabe.acquisitionCost}
              onChange={(acquisitionCost) => aendern({ acquisitionCost })}
            />
          )}
        </Feld>
      </div>
    </Abschnitt>
  );
}

function AuskunftFeld({
  prefix,
  name,
  label,
  wert,
  fehler,
  onChange,
}: {
  prefix: string;
  name: 'movable' | 'independentlyUsable';
  label: string;
  wert: Auskunft;
  fehler: FieldErrors;
  onChange: (wert: Auskunft) => void;
}) {
  return (
    <Feld prefix={prefix} name={name} label={label} fehler={fehler}>
      {(bezug) => (
        <select
          {...bezug}
          className="input mt-1"
          required
          value={wert}
          onChange={(event) => onChange(event.target.value as Auskunft)}
        >
          <option value="">bitte wählen</option>
          <option value="JA">ja</option>
          <option value="NEIN">nein</option>
          <option value="UNGEKLAERT">noch nicht geklärt</option>
        </select>
      )}
    </Feld>
  );
}

function MethodeZusatz({ prefix, eingabe, fehler, aendern }: Abschnittsangaben) {
  if (eingabe.method === 'DEGRESSIVE') {
    return (
      <Feld
        prefix={prefix}
        name="depreciation.annualRatePercent"
        label="Jährlicher Satz in Prozent"
        fehler={fehler}
      >
        {(bezug) => (
          <Dezimalfeld
            bezug={bezug}
            wert={eingabe.annualRatePercent}
            onChange={(annualRatePercent) => aendern({ annualRatePercent })}
          />
        )}
      </Feld>
    );
  }
  if (eingabe.method !== 'DIGITAL_ONE_YEAR') return null;
  return (
    <Feld
      prefix={prefix}
      name="depreciation.digitalAssetCategory"
      label="Art des digitalen Wirtschaftsguts"
      fehler={fehler}
    >
      {(bezug) => (
        <select
          {...bezug}
          className="input mt-1"
          required
          value={eingabe.digitalAssetCategory}
          onChange={(event) => aendern({ digitalAssetCategory: event.target.value })}
        >
          <option value="">bitte wählen</option>
          {Object.entries(DIGITALE_KATEGORIE).map(([wert, bezeichnung]) => (
            <option key={wert} value={wert}>
              {bezeichnung}
            </option>
          ))}
        </select>
      )}
    </Feld>
  );
}

function Abschreibung(angaben: Abschnittsangaben) {
  const { prefix, eingabe, fehler, aendern } = angaben;
  const ungeklaert =
    eingabe.movable === 'UNGEKLAERT' || eingabe.independentlyUsable === 'UNGEKLAERT';
  return (
    <Abschnitt titel="Abschreibung">
      <div className={RASTER}>
        <AuskunftFeld
          prefix={prefix}
          name="movable"
          label="Beweglich?"
          wert={eingabe.movable}
          fehler={fehler}
          onChange={(movable) => aendern({ movable })}
        />
        <AuskunftFeld
          prefix={prefix}
          name="independentlyUsable"
          label="Selbständig nutzbar?"
          wert={eingabe.independentlyUsable}
          fehler={fehler}
          onChange={(independentlyUsable) => aendern({ independentlyUsable })}
        />
      </div>
      {ungeklaert ? (
        <p className="alert-warning" role="status">
          Solange das nicht geklärt ist, gilt das Anlagegut als prüfpflichtig: Die EÜR des Betriebs
          lässt sich dann nicht berechnen und ein Abgang nicht erfassen.
        </p>
      ) : null}
      <div className={RASTER}>
        <Feld
          prefix={prefix}
          name="depreciation.method"
          label="Abschreibungsmethode"
          hinweis={METHODE_HINWEIS[eingabe.method]}
          fehler={fehler}
          className="sm:col-span-2 lg:col-span-1"
        >
          {(bezug) => (
            <select
              {...bezug}
              className="input mt-1"
              required
              value={eingabe.method}
              onChange={(event) => aendern(mitMethode(eingabe, event.target.value))}
            >
              <option value="">bitte wählen</option>
              {METHODEN.map((methode) => (
                <option key={methode} value={methode}>
                  {methodeText(methode)}
                </option>
              ))}
            </select>
          )}
        </Feld>
        <MethodeZusatz {...angaben} />
        <Feld
          prefix={prefix}
          name="usefulLifeMonths"
          label="Nutzungsdauer in Monaten"
          fehler={fehler}
        >
          {(bezug) => (
            <input
              {...bezug}
              type="number"
              className="input mt-1 tabular-nums"
              required
              min={1}
              max={1200}
              step={1}
              value={eingabe.usefulLifeMonths}
              onChange={(event) => aendern({ usefulLifeMonths: event.target.value })}
            />
          )}
        </Feld>
        <Feld
          prefix={prefix}
          name="businessUsePercent"
          label="Betriebliche Nutzung in Prozent"
          hinweis="Zwischen 10 und 100. Die AfA rechnet immer mit den vollen Kosten."
          fehler={fehler}
        >
          {(bezug) => (
            <Dezimalfeld
              bezug={bezug}
              wert={eingabe.businessUsePercent}
              onChange={(businessUsePercent) => aendern({ businessUsePercent })}
            />
          )}
        </Feld>
      </div>
      <Feld
        prefix={prefix}
        name="evidence"
        label="Nachweis"
        hinweis={NACHWEIS_HINWEIS}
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
            value={eingabe.evidence}
            onChange={(event) => aendern({ evidence: event.target.value })}
          />
        )}
      </Feld>
    </Abschnitt>
  );
}

function FruehereJahre({ prefix, eingabe, fehler, aendern }: Abschnittsangaben) {
  return (
    <Abschnitt titel="AfA früherer Jahre">
      <label className="flex items-start gap-2 text-sm text-primary" htmlFor={`${prefix}-vorjahre`}>
        <input
          id={`${prefix}-vorjahre`}
          type="checkbox"
          className="mt-1"
          checked={eingabe.vorjahre}
          onChange={(event) => aendern({ vorjahre: event.target.checked })}
        />
        <span>
          Ein Teil der AfA ist schon außerhalb dieses Plans berücksichtigt
          <span className="block text-xs text-muted">
            Nötig, wenn die Anschaffung in einem gesperrten Wirtschaftsjahr liegt. Liegt sie vor dem
            ersten Wirtschaftsjahr dieser Buchhaltung, gehört die dort abgezogene AfA ebenfalls
            hierher; ohne die Angabe beginnt der AfA-Plan schon mit der Anschaffung.
          </span>
        </span>
      </label>
      {eingabe.vorjahre ? (
        <div className={RASTER}>
          <Feld
            prefix={prefix}
            name="openingDepreciation.until"
            label="Abgezogen bis"
            hinweis="Letzter Tag des letzten gesperrten oder hier nicht geführten Wirtschaftsjahres."
            fehler={fehler}
          >
            {(bezug) => (
              <input
                {...bezug}
                type="date"
                className="input mt-1"
                required
                min={eingabe.acquisitionDate || undefined}
                value={eingabe.openingUntil}
                onChange={(event) => aendern({ openingUntil: event.target.value })}
              />
            )}
          </Feld>
          <Feld
            prefix={prefix}
            name="openingDepreciation.amount"
            label="Bis dahin abgezogene AfA (EUR)"
            hinweis="0, wenn keine AfA abgezogen wurde. Versäumte AfA holt der Plan nicht nach."
            fehler={fehler}
          >
            {(bezug) => (
              <Dezimalfeld
                bezug={bezug}
                wert={eingabe.openingAmount}
                onChange={(openingAmount) => aendern({ openingAmount })}
              />
            )}
          </Feld>
          <Feld
            prefix={prefix}
            name="openingDepreciation.evidence"
            label="Nachweis der früheren AfA"
            hinweis="Zum Beispiel das Anlagenverzeichnis des Vorjahres."
            fehler={fehler}
          >
            {(bezug) => (
              <input
                {...bezug}
                className="input mt-1"
                required
                minLength={3}
                maxLength={1000}
                autoComplete="off"
                value={eingabe.openingEvidence}
                onChange={(event) => aendern({ openingEvidence: event.target.value })}
              />
            )}
          </Feld>
        </div>
      ) : null}
    </Abschnitt>
  );
}

function Ursprungsbeleg({
  clientId,
  belege,
  wert,
  disabled,
  onChange,
}: {
  clientId: string;
  belege: Belegvorrat | null;
  wert: string | null;
  disabled: boolean;
  onChange: (dokumentId: string | null) => void;
}) {
  if (belege === null) {
    return (
      <p className="text-xs text-muted">
        Die Belege konnten nicht geladen werden. Der Ursprungsbeleg bleibt, wie er ist.
      </p>
    );
  }
  return (
    <DocumentPicker
      clientId={clientId}
      legend="Ursprungsbeleg (optional)"
      limit={1}
      documents={belege.documents}
      total={belege.total}
      truncated={belege.total > belege.documents.length}
      titel={belege.titel}
      matches={[]}
      selected={wert === null ? [] : [wert]}
      disabled={disabled}
      hint="Die Rechnung zum Anlagegut. Sie darf nicht zugleich als Aufwand gebucht sein."
      onChange={(auswahl) => onChange(auswahl.at(-1) ?? null)}
    />
  );
}

/** Vorgaben und Aufruf des Formulars: neu anlegen oder ein Anlagegut ändern. */
interface Vorhaben {
  readonly vorgang: 'anlegen' | 'aendern';
  readonly start: AnlageEingabe;
  readonly slot?: string;
  readonly betriebe: readonly Betriebswahl[] | null;
  readonly knopf: string;
  readonly senden: (
    body: Record<string, unknown>,
    eingabe: AnlageEingabe,
  ) => Promise<ActionResult & { anlageId?: string }>;
  readonly erfolg: (
    eingabe: AnlageEingabe,
    anlageId: string | undefined,
  ) => { text: string; links: readonly { label: string; href: string }[] };
  readonly nachErfolg?: () => void;
}

function AnlageFormular({
  clientId,
  belege,
  heute,
  leitung,
  vorhaben,
}: {
  clientId: string;
  belege: Belegvorrat | null;
  heute: string;
  leitung: boolean;
  vorhaben: Vorhaben;
}) {
  const prefix = useId();
  const [eingabe, setEingabe] = useState(vorhaben.start);
  const [gespeichert, setGespeichert] = useState(eingabe);
  useUngespeichert(JSON.stringify(eingabe) !== JSON.stringify(gespeichert));
  const { fehler, setzen, leeren } = useFeldfehler();
  const berichtigung = useBerichtigung(leitung);
  const { run, busy, feedback } = useFibuAction(vorhaben.slot ? { slot: vorhaben.slot } : {});
  const angaben: Abschnittsangaben = {
    prefix,
    eingabe,
    fehler,
    aendern: (neu) => setEingabe((bisher) => ({ ...bisher, ...neu })),
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const unlesbar = eingabefehler(eingabe);
    setzen(unlesbar);
    const [erstes] = Object.keys(unlesbar);
    if (erstes !== undefined) {
      document.getElementById(`${prefix}-${erstes}`)?.focus();
      return;
    }
    leeren();
    await run(() => vorhaben.senden({ ...anlageBody(eingabe), ...berichtigung.body }, eingabe), {
      ...berichtigung.anmeldung,
      success: (result) => ({
        tone: 'success',
        ...vorhaben.erfolg(eingabe, result.anlageId),
      }),
      failure: anlageFehlerText(vorhaben.vorgang, leitung),
      onFailure: (result: FibuFehlschlag) => {
        setzen(anlageFeldfehler(result));
        berichtigung.pruefen(result);
      },
      onSuccess: () => {
        setGespeichert(eingabe);
        berichtigung.erledigt();
        vorhaben.nachErfolg?.();
      },
    });
  }

  return (
    <form className="card space-y-6 p-4 sm:p-6" onSubmit={(event) => void submit(event)}>
      <Bezeichnung {...angaben} betriebe={vorhaben.betriebe} />
      <Anschaffung {...angaben} heute={heute} />
      <Ursprungsbeleg
        clientId={clientId}
        belege={belege}
        wert={eingabe.sourceDocumentId}
        disabled={busy}
        onChange={(sourceDocumentId) => angaben.aendern({ sourceDocumentId })}
      />
      <Abschreibung {...angaben} />
      <FruehereJahre {...angaben} />
      <BerichtigungFeld prefix={prefix} berichtigung={berichtigung} fehler={fehler} />
      <ActionFeedback feedback={feedback} />
      <button type="submit" className="btn-primary" disabled={busy}>
        {busy ? 'Speichert…' : vorhaben.knopf}
      </button>
    </form>
  );
}

interface Formularangaben {
  clientId: string;
  belege: Belegvorrat | null;
  /** Berliner Kalendertag. */
  heute: string;
  /** Leitung: Sie darf eine Berichtigung geprüfter Jahre begründen. */
  leitung: boolean;
}

/** Neues Anlagegut; nach dem Speichern steht ein leeres Formular für das nächste bereit. */
export function AnlageAnlegenForm({
  betriebe,
  betrieb,
  ...angaben
}: Formularangaben & {
  betriebe: readonly Betriebswahl[];
  /** Vorgewählter Betrieb; leer: Die Person wählt. */
  betrieb: string;
}) {
  const [nummer, setNummer] = useState(0);
  const { clientId } = angaben;
  const vorhaben: Vorhaben = {
    vorgang: 'anlegen',
    start: leereAnlage(betrieb),
    slot: 'fibu-anlage-neu',
    betriebe,
    knopf: 'Anlagegut anlegen',
    senden: (body, { businessUnitId }) =>
      callAction(() => anlageAnlegenAction(clientId, { businessUnitId, ...body })),
    erfolg: ({ inventoryNumber, name }, anlageId) => ({
      text: `${inventoryNumber.trim()} ${name.trim()} ist angelegt und steht beim Buchen auf Anlagekonten zur Auswahl.`,
      links: anlageId
        ? [{ label: 'AfA-Plan ansehen', href: fibuHref(clientId, `anlagen/${anlageId}`) }]
        : [],
    }),
    nachErfolg: () => setNummer((bisher) => bisher + 1),
  };
  return <AnlageFormular key={nummer} {...angaben} vorhaben={vorhaben} />;
}

export function AnlageAendernForm({ anlage, ...angaben }: Formularangaben & { anlage: Anlagegut }) {
  const { clientId } = angaben;
  const [stand, setStand] = useState(() => standDer(anlage));
  const vorhaben: Vorhaben = {
    vorgang: 'aendern',
    start: eingabeAus(anlage),
    betriebe: null,
    knopf: 'Änderungen speichern',
    senden: async (body) => {
      const result = await callAction(() =>
        anlageAendernAction(clientId, { anlageId: anlage.id, stand, body }),
      );
      if (result.ok) setStand(result.stand);
      return result;
    },
    erfolg: ({ inventoryNumber, name }) => ({
      text: `${inventoryNumber.trim()} ${name.trim()} ist geändert, der AfA-Plan neu berechnet.`,
      links: [{ label: 'AfA-Plan ansehen', href: fibuHref(clientId, `anlagen/${anlage.id}`) }],
    }),
  };
  return <AnlageFormular {...angaben} vorhaben={vorhaben} />;
}
