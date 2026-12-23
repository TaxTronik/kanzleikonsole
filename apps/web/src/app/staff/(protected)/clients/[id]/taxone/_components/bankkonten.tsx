'use client';

// =============================================================================
// Bankkonten der Bankquelle in der Mandantenakte: anlegen, ändern, Standardkonto
// und Geldkonto. Fachkatalog: FIBU-NACHWEIS-001 (Konsole); im Dienst FIBU-BANK-001
// (ungeprüfte Entwürfe)
//
// fibu liest einen Kontoauszug in das Standardkonto ein, sonst in das einzige Konto.
// Fehlt es oder nennt der Auszug eine andere IBAN, bleibt der Beleg liegen (FP-A7-16);
// hier behebt die Kanzlei das: Konto anlegen, IBAN berichtigen oder ein anderes Konto
// zum Standardkonto machen. `bankkontoSpeichern` ersetzt das ganze Konto; Änderungen
// schicken deshalb auch die Angaben mit, die diese Seite nicht zeigt (BIC, Bankname).
// Eine ungültige IBAN aus dem Bestand meldet fibu als `ibanValid: false`; gespeichert
// bleibt sie, bis jemand sie ändert. Geprüft wird die IBAN nur im Dienst.
//
// Hat der Mandant mehrere Betriebe, nennt das Bankkonto den, dem seine Umsätze gehören
// (FP-A2-13). Zur Wahl stehen aktive Betriebe; andere lehnt fibu ab.
// =============================================================================

import Link from 'next/link';
import { useId, useState, useTransition } from 'react';
import { GELDKONTO, text } from '@taxtronik/fibu-contract/anzeige';
import { FieldError, fieldErrorProps, type FieldErrors } from '@/components/form-errors';
import { callAction } from '@/lib/call-action';
import { BANKKONTEN_ANKER } from '@/server/fibu/taxone/pfade';

export type Ergebnis = {
  ok: boolean;
  error?: string;
  fieldErrors?: FieldErrors;
  /** Konfliktgrund eines 409 aus fibu. */
  konflikt?: string;
};

export interface Bankkonto {
  id: string;
  label: string;
  iban: string | null;
  /** `false`: Die hinterlegte IBAN ist ungültig (Bestand vor der Prüfung in fibu). */
  ibanValid?: boolean;
  bic: string | null;
  bankName: string | null;
  isDefault: boolean;
  moneyAccountKey: string | null;
  /** Betrieb der Umsätze; `null` ohne Zuordnung. */
  businessUnitId?: string | null;
}

export interface BetriebOption {
  readonly id: string;
  readonly name: string;
  readonly active: boolean;
}

export interface BankkontoEingabe {
  id?: string;
  label: string;
  iban: string | null;
  bic?: string | null;
  bankName?: string | null;
  isDefault: boolean;
  /** Ohne Angabe bleibt die Zuordnung, `null` nimmt sie zurück. */
  businessUnitId?: string | null;
}

export interface BankkontenAktionen {
  saveBankAccount(input: BankkontoEingabe): Promise<Ergebnis>;
  assignMoneyAccount(bankAccountId: string, moneyAccountKey: string | null): Promise<Ergebnis>;
}

const FEHLGESCHLAGEN = 'Das hat nicht geklappt.';
const FELDER = ['label', 'iban'] as const;

/** Das ganze Konto, wie fibu es beim Speichern erwartet (siehe Kopf). */
function alsEingabe(konto: Bankkonto): BankkontoEingabe {
  const { id, label, iban, bic, bankName, isDefault } = konto;
  return { id, label, iban, bic, bankName, isDefault };
}

/** Bezeichnung und IBAN; Fehler des Dienstes stehen am Feld. */
function BankkontoFormular({
  name,
  start,
  knopf,
  gesperrt,
  speichern,
  onGespeichert,
  onAbbrechen,
}: {
  name: string;
  start: { label: string; iban: string };
  knopf: string;
  gesperrt: boolean;
  speichern: (werte: { label: string; iban: string | null }) => Promise<Ergebnis>;
  onGespeichert: () => void;
  onAbbrechen?: () => void;
}) {
  const prefix = useId();
  const [werte, setWerte] = useState(start);
  const [fehler, setFehler] = useState<Ergebnis | null>(null);
  const [laeuft, startTransition] = useTransition();
  const aus = gesperrt || laeuft;
  const amFeld = FELDER.some((feld) => fehler?.fieldErrors?.[feld]?.length);

  const absenden = () =>
    startTransition(async () => {
      const ergebnis = await callAction(() =>
        speichern({ label: werte.label.trim(), iban: werte.iban.trim() || null }),
      );
      setFehler(ergebnis.ok ? null : ergebnis);
      if (ergebnis.ok) onGespeichert();
    });

  return (
    <form
      aria-label={name}
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        absenden();
      }}
    >
      {fehler && !amFeld ? (
        <p role="alert" className="alert-error-sm">
          {fehler.error ?? FEHLGESCHLAGEN}
        </p>
      ) : null}
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          Bezeichnung
          <input
            className="input mt-1 block"
            value={werte.label}
            onChange={(event) => setWerte({ ...werte, label: event.target.value })}
            required
            minLength={2}
            maxLength={120}
            disabled={aus}
            {...fieldErrorProps('label', fehler?.fieldErrors, { prefix })}
          />
        </label>
        <label className="text-sm">
          IBAN
          <input
            className="input mt-1 block"
            value={werte.iban}
            onChange={(event) => setWerte({ ...werte, iban: event.target.value })}
            maxLength={42}
            autoComplete="off"
            spellCheck={false}
            disabled={aus}
            {...fieldErrorProps('iban', fehler?.fieldErrors, { prefix })}
          />
        </label>
        <button type="submit" className="btn-secondary" disabled={aus}>
          {knopf}
        </button>
        {onAbbrechen ? (
          <button type="button" className="btn-secondary" disabled={laeuft} onClick={onAbbrechen}>
            Abbrechen
          </button>
        ) : null}
      </div>
      {amFeld ? (
        <div role="alert">
          {FELDER.map((feld) => (
            <FieldError
              key={feld}
              name={feld}
              errors={fehler?.fieldErrors?.[feld]}
              prefix={prefix}
            />
          ))}
        </div>
      ) : null}
    </form>
  );
}

/** Zuordnung zum Betrieb; ohne Auswahl, solange es nur einen gibt. */
function BetriebWahl({
  konto,
  betriebe,
  gesperrt,
  onWahl,
}: {
  konto: Bankkonto;
  betriebe: readonly BetriebOption[];
  gesperrt: boolean;
  onWahl: (businessUnitId: string | null) => void;
}) {
  const zugeordnet = konto.businessUnitId ?? null;
  const wahl = betriebe.filter((betrieb) => betrieb.active || betrieb.id === zugeordnet);
  if (wahl.length < 2 && zugeordnet === null) return null;
  return (
    <label className="max-w-full text-sm">
      <span className="sr-only">Betrieb für {konto.label}</span>
      <select
        className="input max-w-full"
        value={zugeordnet ?? ''}
        disabled={gesperrt}
        onChange={(event) => onWahl(event.target.value || null)}
      >
        <option value="">Ohne Betrieb</option>
        {wahl.map((betrieb) => (
          <option key={betrieb.id} value={betrieb.id} disabled={!betrieb.active}>
            {betrieb.name}
            {betrieb.active ? '' : ' (inaktiv)'}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Fester Text, wenn fibu den Betrieb ablehnt: Er wurde inzwischen stillgelegt. */
async function betriebAntwort(antwort: Promise<Ergebnis>): Promise<Ergebnis> {
  const ergebnis = await antwort;
  return ergebnis.konflikt === 'STATUS_UNPASSEND'
    ? {
        ...ergebnis,
        error: 'Dieser Betrieb ist nicht mehr aktiv. Bitte laden Sie die Seite neu.',
      }
    : ergebnis;
}

function Kontozeile({
  konto,
  betriebe,
  mehrere,
  moneyAccountKeys,
  gesperrt,
  actions,
  run,
  onGespeichert,
}: {
  konto: Bankkonto;
  betriebe: readonly BetriebOption[];
  mehrere: boolean;
  moneyAccountKeys: readonly string[];
  gesperrt: boolean;
  actions: BankkontenAktionen;
  run: (work: () => Promise<Ergebnis>, meldung?: string) => void;
  onGespeichert: (meldung: string) => void;
}) {
  const [offen, setOffen] = useState(false);
  return (
    <li className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-0 flex-1 basis-60">
          <span className="block font-medium break-words">
            {konto.label}
            {konto.isDefault ? ' (Standard)' : ''}
          </span>
          <span className="block text-xs break-all text-muted">{konto.iban ?? 'Ohne IBAN'}</span>
        </span>
        <label className="max-w-full text-sm">
          <span className="sr-only">Geldkonto für {konto.label}</span>
          <select
            className="input max-w-full"
            value={konto.moneyAccountKey ?? ''}
            disabled={gesperrt}
            onChange={(event) =>
              run(() => actions.assignMoneyAccount(konto.id, event.target.value || null))
            }
          >
            <option value="">Kein Geldkonto (nicht buchbar)</option>
            {moneyAccountKeys.map((key) => (
              <option key={key} value={key}>
                {text(GELDKONTO, key)}
              </option>
            ))}
          </select>
        </label>
        <BetriebWahl
          konto={konto}
          betriebe={betriebe}
          gesperrt={gesperrt}
          onWahl={(businessUnitId) =>
            run(() =>
              betriebAntwort(actions.saveBankAccount({ ...alsEingabe(konto), businessUnitId })),
            )
          }
        />
        {mehrere && !konto.isDefault ? (
          <button
            type="button"
            className="btn-secondary"
            disabled={gesperrt}
            aria-label={`${konto.label} als Standardkonto verwenden`}
            onClick={() =>
              run(
                () => actions.saveBankAccount({ ...alsEingabe(konto), isDefault: true }),
                `„${konto.label}“ ist jetzt das Standardkonto.`,
              )
            }
          >
            Als Standardkonto verwenden
          </button>
        ) : null}
        <button
          type="button"
          className="btn-secondary"
          disabled={gesperrt}
          aria-expanded={offen}
          aria-label={`${konto.label} bearbeiten`}
          onClick={() => setOffen(!offen)}
        >
          Bearbeiten
        </button>
      </div>
      {konto.ibanValid === false ? (
        <p className="alert-warning text-sm">
          Prüfziffer oder Länge dieser IBAN stimmt nicht. Kontoauszüge mit der richtigen IBAN nimmt
          die Finanzbuchführung für dieses Konto nicht an, bis die IBAN berichtigt ist.
        </p>
      ) : null}
      {offen ? (
        <BankkontoFormular
          name={`${konto.label} bearbeiten`}
          start={{ label: konto.label, iban: konto.iban ?? '' }}
          knopf="Bankkonto speichern"
          gesperrt={gesperrt}
          speichern={(werte) => actions.saveBankAccount({ ...alsEingabe(konto), ...werte })}
          onGespeichert={() => {
            setOffen(false);
            onGespeichert('Das Bankkonto ist gespeichert.');
          }}
          onAbbrechen={() => setOffen(false)}
        />
      ) : null}
    </li>
  );
}

/** Wozu das Konto dient und was gerade fehlt. */
function Kontenstand({ accounts }: { accounts: readonly Bankkonto[] }) {
  if (accounts.length === 0) {
    return (
      <p className="text-sm text-muted">
        Noch kein Bankkonto. Ohne Bankkonto lassen sich keine Kontoauszüge einlesen.
      </p>
    );
  }
  if (accounts.length > 1 && !accounts.some((konto) => konto.isDefault)) {
    return (
      <p className="alert-warning text-sm">
        Kein Konto ist das Standardkonto. Kontoauszüge lassen sich erst einlesen, wenn eines
        festgelegt ist.
      </p>
    );
  }
  return (
    <p className="text-sm text-muted">
      {accounts.length > 1
        ? 'Kontoauszüge kommen in das Standardkonto.'
        : 'Kontoauszüge kommen in dieses Konto.'}{' '}
      Nennt ein Kontoauszug eine andere IBAN, wird er nicht eingelesen.
    </p>
  );
}

export function Bankkonten({
  accounts,
  betriebe,
  moneyAccountKeys,
  darfVerwalten,
  actions,
}: {
  accounts: Bankkonto[];
  betriebe: readonly BetriebOption[];
  moneyAccountKeys: readonly string[];
  darfVerwalten: boolean;
  actions: BankkontenAktionen;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);
  // Nach dem Anlegen beginnt das Formular leer.
  const [angelegt, setAngelegt] = useState(0);
  const gesperrt = pending || !darfVerwalten;

  const gespeichert = (text: string | null) => {
    setError(null);
    setMeldung(text);
  };
  /** Speichern aus einem Formular; die Meldung zum vorigen Speichern gilt nicht mehr. */
  const speichern = (eingabe: BankkontoEingabe) => {
    setMeldung(null);
    return actions.saveBankAccount(eingabe);
  };
  const run = (work: () => Promise<Ergebnis>, erfolg: string | null = null) =>
    startTransition(async () => {
      const result = await callAction(work);
      if (result.ok) return gespeichert(erfolg);
      setMeldung(null);
      setError(result.error ?? FEHLGESCHLAGEN);
    });

  return (
    <section id={BANKKONTEN_ANKER} className="card scroll-mt-20 space-y-4 p-5">
      <h2 className="text-lg font-semibold">Bankkonten</h2>
      {error ? (
        <p role="alert" className="alert-error-sm">
          {error}
        </p>
      ) : null}
      <div role="status">
        {meldung ? (
          <p className="alert-success-sm">
            {meldung} Wartet noch ein Kontoauszug darauf, übergeben Sie ihn in der{' '}
            <Link href="/staff/fibu" className="underline">
              Arbeitsliste
            </Link>{' '}
            erneut.
          </p>
        ) : null}
      </div>
      <Kontenstand accounts={accounts} />
      {accounts.length > 0 && betriebe.filter((betrieb) => betrieb.active).length > 1 ? (
        <p className="text-sm text-muted">
          Der Betrieb am Bankkonto bestimmt, in wessen Stapel seine Transaktionen kommen. Ohne
          Betrieb übernehmen Sie sie beim Anlegen eines Stapels oder im geöffneten Stapel.
        </p>
      ) : null}
      {accounts.length > 0 ? (
        <ul className="space-y-4">
          {accounts.map((konto) => (
            <Kontozeile
              key={konto.id}
              konto={konto}
              betriebe={betriebe}
              mehrere={accounts.length > 1}
              moneyAccountKeys={moneyAccountKeys}
              gesperrt={gesperrt}
              actions={{ ...actions, saveBankAccount: speichern }}
              run={run}
              onGespeichert={gespeichert}
            />
          ))}
        </ul>
      ) : null}
      <BankkontoFormular
        key={angelegt}
        name="Bankkonto anlegen"
        start={{ label: '', iban: '' }}
        knopf="Bankkonto anlegen"
        gesperrt={gesperrt}
        speichern={(werte) => speichern({ ...werte, isDefault: accounts.length === 0 })}
        onGespeichert={() => {
          setAngelegt((n) => n + 1);
          gespeichert('Das Bankkonto ist angelegt.');
        }}
      />
    </section>
  );
}
