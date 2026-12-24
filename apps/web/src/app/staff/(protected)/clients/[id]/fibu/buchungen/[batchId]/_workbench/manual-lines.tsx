'use client';

// =============================================================================
// Zeilen einer manuellen Buchung: Konto, Soll, Haben und Steuer
// Fachkatalog: FIBU-POST-BALANCE-001, FIBU-TAX-KEY-001, FIBU-DIENST-001
// (ungeprüfte Entwürfe)
//
// Eine Zeile mit Steuerschlüssel oder Steuerregel ist Bemessungsgrundlage; die Steuer
// muss centgenau auf dem Steuerkonto stehen (prüft fibu). Die Regel steht neben dem
// Schlüssel, weil § 13b, innergemeinschaftliche Umsätze, Ausfuhr und OSS keinen
// Schlüssel haben. „ohne“ ist keine Angabe: Aus der Zeile entsteht kein Steuerfakt.
// Auf Erlös- und Aufwandskonten nennt die Maske das vor dem Speichern
// (`MissingTaxNote`), gesperrt wird nicht: Umbuchungen brauchen keine Steuer.
// =============================================================================

import {
  betrag,
  bestimmungslandsatzNoetigInZeile,
  centAus,
  dezimalAus,
  zeilensummen,
  type Buchungszeile,
} from '@taxtronik/fibu-contract/anzeige';
import { Rollbereich } from '@/components/fibu/rollbereich';
import { ACCOUNT_LIST_ID, TaxRuleOptions } from './posting-components';
import type { Buchungskatalog, Zuordnungen } from './typen';
import { mitKonto, ZuordnungFeld } from './zuordnung';

const ERGEBNISKONTEN: ReadonlySet<string> = new Set(['REVENUE', 'EXPENSE']);

/** Zeilen auf Erlös- und Aufwandskonten als Text, auf Wunsch nur bestimmte. */
function resultAccountLines(
  catalog: Buchungskatalog,
  lines: readonly Buchungszeile[],
  matches: (line: Buchungszeile) => boolean = () => true,
): string[] {
  return lines.flatMap((line, index) => {
    if (!matches(line)) return [];
    const code = line.accountCode.trim();
    const account = catalog.accounts.find((entry) => entry.code === code);
    if (!account || !ERGEBNISKONTEN.has(account.kind)) return [];
    return [`Zeile ${index + 1} (${account.code} ${account.name})`];
  });
}

/**
 * Unbar auf einem Erlös- oder Aufwandskonto: Der Betrag fehlte in der EÜR, deshalb weist
 * fibu die Buchung ab (FIBU-EUER-001), nennt aber weder Konto noch Ausweg.
 */
export function NonCashNote({
  catalog,
  lines,
}: {
  catalog: Buchungskatalog;
  lines: readonly Buchungszeile[];
}) {
  const affected = resultAccountLines(catalog, lines);
  if (affected.length === 0) return null;
  return (
    <p className="alert-warning" role="note">
      Unbar auf {affected.join(', ')}: So lässt sich die Buchung nicht erfassen, der Betrag würde in
      der EÜR fehlen. Wählen Sie als EÜR-Wirkung bei einer Zahlung „zum Zahlungstag“, bei
      Privatnutzung, Entnahmen und privat bezahlten Ausgaben „unbar, angesetzt“. AfA buchen Sie am
      Anlagegut.
    </p>
  );
}

export function MissingTaxNote({
  catalog,
  lines,
}: {
  catalog: Buchungskatalog;
  lines: readonly Buchungszeile[];
}) {
  // Diese Beträge können in der Voranmeldung fehlen.
  const missing = resultAccountLines(catalog, lines, (line) => !line.taxCode && !line.taxRuleCode);
  if (missing.length === 0) return null;
  const noTax = catalog.taxRules.find((rule) => rule.code === 'NO_TAX')?.label;
  return (
    <p className="alert-warning" role="note">
      Ohne Steuerangabe: {missing.join(', ')}. Der Betrag fehlt so in Voranmeldung und
      Jahreserklärung. Wählen Sie Steuerschlüssel oder Steuerregel
      {noTax ? `; gehört keine Umsatzsteuer dazu, die Steuerregel „${noTax}“` : ''}.
    </p>
  );
}

interface LineProps {
  readonly line: Buchungszeile;
  readonly index: number;
  readonly catalog: Buchungskatalog;
  readonly onChange: (next: Buchungszeile) => void;
}

function LineTax({ line, index, catalog, onChange }: LineProps) {
  const id = `fibu-ml${index}`;
  const rule = line.taxRuleCode ?? '';
  return (
    <div className="space-y-1">
      <label className="sr-only" htmlFor={`${id}-tax`}>
        Steuerschlüssel Zeile {index + 1}
      </label>
      <select
        id={`${id}-tax`}
        className="input"
        value={line.taxCode}
        onChange={(event) =>
          onChange({ ...line, taxCode: event.target.value, taxRuleCode: '', taxRate: '' })
        }
      >
        <option value="">ohne Schlüssel</option>
        {catalog.taxKeys.map((taxKey) => (
          <option key={taxKey.code} value={taxKey.code}>
            {taxKey.code} · {taxKey.label}
          </option>
        ))}
      </select>
      <label className="sr-only" htmlFor={`${id}-rule`}>
        Steuerregel Zeile {index + 1}
      </label>
      <select
        id={`${id}-rule`}
        className="input"
        value={rule}
        disabled={line.taxCode !== ''}
        onChange={(event) => onChange({ ...line, taxRuleCode: event.target.value, taxRate: '' })}
      >
        <option value="">{line.taxCode ? 'Regel aus Steuerschlüssel' : 'ohne Steuerregel'}</option>
        <TaxRuleOptions catalog={catalog} selected={rule} />
      </select>
      {bestimmungslandsatzNoetigInZeile(catalog, line) ? (
        <>
          <label className="label-sm block" htmlFor={`${id}-rate`}>
            Steuersatz des Bestimmungslands Zeile {index + 1} (%)
            <input
              id={`${id}-rate`}
              className="input mt-1 text-right tabular-nums"
              inputMode="decimal"
              aria-describedby={`${id}-rate-hint`}
              value={line.taxRate ?? ''}
              onChange={(event) => onChange({ ...line, taxRate: event.target.value })}
            />
          </label>
          <p id={`${id}-rate-hint`} className="text-xs text-muted">
            Auf der Zeile des Steuerkontos leer lassen.
          </p>
        </>
      ) : null}
    </div>
  );
}

function LineRow({
  zuordnungen,
  removable,
  onRemove,
  ...props
}: LineProps & { zuordnungen: Zuordnungen; removable: boolean; onRemove: () => void }) {
  const { line, index, catalog, onChange } = props;
  return (
    <tr className="align-top">
      <td className="space-y-2 px-1 py-1">
        <label className="sr-only" htmlFor={`fibu-ml${index}-account`}>
          Konto Zeile {index + 1}
        </label>
        <input
          id={`fibu-ml${index}-account`}
          className="input font-mono"
          list={ACCOUNT_LIST_ID}
          value={line.accountCode}
          onChange={(event) => onChange(mitKonto(line, event.target.value, catalog, zuordnungen))}
        />
        <ZuordnungFeld
          id={`fibu-ml${index}-assignment`}
          zeile={line}
          catalog={catalog}
          zuordnungen={zuordnungen}
          disabled={false}
          zusatz={` Zeile ${index + 1}`}
          onChange={onChange}
        />
      </td>
      {(['debit', 'credit'] as const).map((side) => (
        <td key={side} className="px-1 py-1">
          <label className="sr-only" htmlFor={`fibu-ml${index}-${side}`}>
            {side === 'debit' ? 'Soll' : 'Haben'} Zeile {index + 1}
          </label>
          <input
            id={`fibu-ml${index}-${side}`}
            className="input text-right tabular-nums"
            inputMode="decimal"
            value={line[side]}
            onChange={(event) => onChange({ ...line, [side]: event.target.value })}
          />
        </td>
      ))}
      <td className="px-1 py-1">
        <LineTax {...props} />
      </td>
      <td className="px-1 py-1">
        {removable ? (
          <button
            type="button"
            className="btn-secondary"
            onClick={onRemove}
            aria-label={`Zeile ${index + 1} entfernen`}
          >
            ×
          </button>
        ) : null}
      </td>
    </tr>
  );
}

export function LinesTable({
  lines,
  catalog,
  zuordnungen,
  balanced,
  onChange,
}: {
  lines: readonly Buchungszeile[];
  catalog: Buchungskatalog;
  zuordnungen: Zuordnungen;
  balanced: boolean;
  onChange: (next: readonly Buchungszeile[]) => void;
}) {
  const totals = zeilensummen(lines);
  return (
    <Rollbereich label="Buchungszeilen">
      <table className="w-full min-w-[42rem] text-sm">
        <thead>
          <tr className="border-b border-default">
            <th className="th w-[24%]">Konto</th>
            <th className="th w-[16%] text-right">Soll</th>
            <th className="th w-[16%] text-right">Haben</th>
            <th className="th">Steuerschlüssel oder Steuerregel</th>
            <th className="th">
              <span className="sr-only">Entfernen</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => (
            <LineRow
              key={line.key}
              line={line}
              index={index}
              catalog={catalog}
              zuordnungen={zuordnungen}
              removable={lines.length > 2}
              onChange={(next) =>
                onChange(lines.map((entry) => (entry.key === next.key ? next : entry)))
              }
              onRemove={() => onChange(lines.filter((entry) => entry.key !== line.key))}
            />
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-default font-semibold">
            <td className="px-1 py-2">Summe</td>
            <td className="px-1 py-2 text-right tabular-nums">{betrag(dezimalAus(totals.soll))}</td>
            <td className="px-1 py-2 text-right tabular-nums">
              {betrag(dezimalAus(totals.haben))}
            </td>
            <td colSpan={2} className="px-1 py-2 text-xs font-normal">
              {balanced ? 'Soll = Haben' : 'Soll und Haben müssen übereinstimmen'}
            </td>
          </tr>
        </tfoot>
      </table>
    </Rollbereich>
  );
}

function originalLineText(catalog: Buchungskatalog, line: Buchungszeile): string {
  const name = catalog.accounts.find((account) => account.code === line.accountCode)?.name;
  const seite = line.debit ? 'Soll' : 'Haben';
  const eingabe = line.debit || line.credit;
  const cent = centAus(eingabe);
  const wert = cent === null ? eingabe : betrag(dezimalAus(cent));
  const regel = catalog.taxRules.find((rule) => rule.code === line.taxRuleCode)?.label;
  const steuer = line.taxCode
    ? `, Steuerschlüssel ${line.taxCode}`
    : line.taxRuleCode
      ? `, ${regel ?? line.taxRuleCode}`
      : '';
  return `${line.accountCode} ${name ?? ''}: ${seite} ${wert}${steuer}`;
}

/** Zeilen des stornierten Originals zum Vergleich und zum Übernehmen. */
export function OriginalLines({
  lines,
  catalog,
  onAdopt,
}: {
  lines: readonly Buchungszeile[];
  catalog: Buchungskatalog;
  onAdopt: () => void;
}) {
  if (lines.length === 0) return null;
  return (
    <div className="space-y-2 rounded border border-default p-3 text-sm">
      <p className="font-semibold text-primary">Das Original buchte</p>
      <ul className="space-y-0.5 text-secondary" aria-label="Zeilen des Originals">
        {lines.map((line) => (
          <li key={line.key} className="tabular-nums">
            {originalLineText(catalog, line)}
          </li>
        ))}
      </ul>
      <button type="button" className="btn-secondary" onClick={onAdopt}>
        Zeilen des Originals übernehmen
      </button>
    </div>
  );
}
