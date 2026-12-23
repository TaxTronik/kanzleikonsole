'use client';

// =============================================================================
// Kontierungszeilen einer Zahlung (Komponenten der Buchung)
// Fachkatalog: FIBU-POST-BALANCE-001, FIBU-TAX-KEY-001, FIBU-CHART-001
// (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380): `PostingComponents` und
// `AccountPicker`. Geführt: Buchungszweck mit Standardkonto und Steuerregel
// (`zweckAnwenden`). Klassisch: Konto mit Steuerschlüssel (DATEV-BU-Schlüssel)
// oder ausdrücklicher Steuerregel; „Nicht steuerbar / ohne Automatik“ (NO_TAX) ist
// eine davon und geht ausdrücklich an fibu, auch nach einem Zweck mit Steuer
// (FP-A9-04). Je Komponente ein Bruttobetrag; mehrere Komponenten teilen eine Zahlung auf (Netto + Steuer = Brutto rechnet fibu je
// Komponente). Welche Regel gilt, sagt `regelDerKomponente` aus
// `@taxtronik/fibu-contract/anzeige`. Die Kontoauswahl nutzt eine gemeinsame
// Datenliste aller Konten des Katalogjahres.
//
// Der Satz des Bestimmungslands (OSS) steht nur dort, wo die Steuerregel ihn
// braucht, Gesellschafter und Anlagegut nur auf Privat- und Anlagekonten
// (`ZuordnungFeld`). Sie gelten nur für diese Steuer bzw. dieses Konto und fallen
// weg, sobald die Person etwas anderes wählt (wie `zweckAnwenden`); sonst gingen
// sie unsichtbar mit (FP-A4-03, FP-A9-03).
// =============================================================================

import {
  bestimmungslandsatzNoetig,
  regelDerKomponente,
  zweckAnwenden,
  type Buchungsmodus,
  type Komponentenentwurf,
} from '@taxtronik/fibu-contract/anzeige';
import type { Buchungskatalog, Zuordnungen } from './typen';
import { mitEinzigerPerson, mitKonto, ZuordnungFeld } from './zuordnung';

export const ACCOUNT_LIST_ID = 'fibu-account-codes';

export function AccountDatalist({ catalog }: { catalog: Buchungskatalog }) {
  return (
    <datalist id={ACCOUNT_LIST_ID}>
      {catalog.accounts.map((account) => (
        <option key={account.code} value={account.code}>
          {`${account.code} ${account.name}`}
        </option>
      ))}
    </datalist>
  );
}

function accountName(catalog: Buchungskatalog, code: string): string | null {
  return catalog.accounts.find((account) => account.code === code.trim())?.name ?? null;
}

function ruleLabel(catalog: Buchungskatalog, code: string): string {
  return catalog.taxRules.find((rule) => rule.code === code)?.label ?? code;
}

interface RowProps {
  readonly index: number;
  readonly component: Komponentenentwurf;
  readonly catalog: Buchungskatalog;
  readonly zuordnungen: Zuordnungen;
  readonly mode: Buchungsmodus;
  readonly disabled: boolean;
  readonly removable: boolean;
  readonly onChange: (next: Komponentenentwurf) => void;
  readonly onRemove: () => void;
}

/** Steuerregeln des Katalogs; eine gespeicherte, die er nicht kennt, bleibt sichtbar. */
export function TaxRuleOptions({
  catalog,
  selected,
}: {
  catalog: Buchungskatalog;
  selected: string;
}) {
  const known = selected === '' || catalog.taxRules.some((rule) => rule.code === selected);
  return (
    <>
      {known ? null : (
        <option value={selected}>{`${selected} (in diesem Jahr nicht verfügbar)`}</option>
      )}
      {catalog.taxRules.map((rule) => (
        <option key={rule.code} value={rule.code}>
          {rule.label}
        </option>
      ))}
    </>
  );
}

function TaxSelectors({ index, component, catalog, disabled, onChange }: RowProps) {
  // Immer die Regel, die beim Speichern gilt. Eine leere Wahl füllte der Dienst
  // mit der Vorgabe des Zwecks, also mit Steuer trotz „keine Steuer“ (FP-A9-04).
  const rule = component.taxKeyCode ? '' : regelDerKomponente(catalog, component);
  return (
    <>
      <label className="label-sm" htmlFor={`fibu-c${index}-key`}>
        Steuerschlüssel
        <select
          id={`fibu-c${index}-key`}
          className="input mt-1"
          value={component.taxKeyCode}
          disabled={disabled}
          onChange={(event) =>
            onChange({ ...component, taxKeyCode: event.target.value, taxRate: '' })
          }
        >
          <option value="">ohne</option>
          {catalog.taxKeys.map((taxKey) => (
            <option key={taxKey.code} value={taxKey.code}>
              {taxKey.code} · {taxKey.label}
            </option>
          ))}
        </select>
      </label>
      <label className="label-sm" htmlFor={`fibu-c${index}-rule`}>
        Steuerregel
        <select
          id={`fibu-c${index}-rule`}
          className="input mt-1"
          value={rule}
          disabled={disabled || component.taxKeyCode !== ''}
          onChange={(event) =>
            onChange({ ...component, taxRuleCode: event.target.value, taxRate: '' })
          }
        >
          {component.taxKeyCode ? <option value="">aus Steuerschlüssel</option> : null}
          <TaxRuleOptions catalog={catalog} selected={rule} />
        </select>
      </label>
    </>
  );
}

function PurposeSelector(props: RowProps) {
  const { index, component, catalog, zuordnungen, disabled, onChange } = props;
  return (
    <label className="label-sm" htmlFor={`fibu-c${index}-purpose`}>
      Buchungszweck
      <select
        id={`fibu-c${index}-purpose`}
        className="input mt-1"
        value={component.purposeCode}
        disabled={disabled}
        onChange={(event) =>
          onChange(
            mitEinzigerPerson(
              zweckAnwenden(
                component,
                catalog.purposes.find((purpose) => purpose.code === event.target.value),
              ),
              catalog,
              zuordnungen,
            ),
          )
        }
      >
        <option value="">bitte wählen</option>
        {catalog.purposes.map((purpose) => (
          <option key={purpose.code} value={purpose.code}>
            {purpose.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function ComponentRow(props: RowProps) {
  const { index, component, catalog, zuordnungen, mode, disabled, removable } = props;
  const { onChange, onRemove } = props;
  const name = accountName(catalog, component.accountCode);
  return (
    <fieldset className="grid min-w-0 grid-cols-1 gap-3 rounded border border-default p-3 sm:grid-cols-2 2xl:grid-cols-3">
      <legend className="px-1 text-xs font-semibold text-secondary">Komponente {index + 1}</legend>
      {mode === 'GUIDED' ? <PurposeSelector {...props} /> : <TaxSelectors {...props} />}
      <label className="label-sm" htmlFor={`fibu-c${index}-account`}>
        Gegenkonto
        <input
          id={`fibu-c${index}-account`}
          className="input mt-1 font-mono"
          list={ACCOUNT_LIST_ID}
          value={component.accountCode}
          disabled={disabled}
          required
          onChange={(event) =>
            onChange(mitKonto(component, event.target.value, catalog, zuordnungen))
          }
        />
        <span className="mt-1 block text-xs text-muted">{name ?? 'Konto unbekannt'}</span>
      </label>
      <ZuordnungFeld
        id={`fibu-c${index}-assignment`}
        zeile={component}
        catalog={catalog}
        zuordnungen={zuordnungen}
        disabled={disabled}
        onChange={onChange}
      />
      {bestimmungslandsatzNoetig(catalog, component) ? (
        <label className="label-sm" htmlFor={`fibu-c${index}-rate`}>
          Steuersatz des Bestimmungslands (%)
          <input
            id={`fibu-c${index}-rate`}
            className="input mt-1 text-right tabular-nums"
            inputMode="decimal"
            value={component.taxRate ?? ''}
            disabled={disabled}
            required
            onChange={(event) => onChange({ ...component, taxRate: event.target.value })}
          />
        </label>
      ) : null}
      <label className="label-sm" htmlFor={`fibu-c${index}-gross`}>
        Betrag brutto (EUR)
        <input
          id={`fibu-c${index}-gross`}
          className="input mt-1 text-right tabular-nums"
          inputMode="decimal"
          value={component.grossAmount}
          disabled={disabled}
          required
          onChange={(event) => onChange({ ...component, grossAmount: event.target.value })}
        />
      </label>
      <label className="label-sm" htmlFor={`fibu-c${index}-side`}>
        Seite
        <select
          id={`fibu-c${index}-side`}
          className="input mt-1"
          value={component.side}
          disabled={disabled}
          onChange={(event) =>
            onChange({ ...component, side: event.target.value as Komponentenentwurf['side'] })
          }
        >
          <option value="">Gegenseite der Zahlung</option>
          <option value="DEBIT">Soll</option>
          <option value="CREDIT">Haben</option>
        </select>
      </label>
      <div className="flex flex-col justify-between gap-2 text-xs text-muted">
        <span>Steuer: {ruleLabel(catalog, regelDerKomponente(catalog, component))}</span>
        {removable ? (
          <button
            type="button"
            className="btn-danger-outline"
            disabled={disabled}
            onClick={onRemove}
          >
            Entfernen
          </button>
        ) : null}
      </div>
    </fieldset>
  );
}

export function PostingComponents({
  components,
  catalog,
  zuordnungen,
  mode,
  disabled,
  onChange,
  onAdd,
}: {
  components: readonly Komponentenentwurf[];
  catalog: Buchungskatalog;
  zuordnungen: Zuordnungen;
  mode: Buchungsmodus;
  disabled: boolean;
  onChange: (next: readonly Komponentenentwurf[]) => void;
  onAdd: () => void;
}) {
  return (
    <div className="space-y-3">
      {components.map((component, index) => (
        <ComponentRow
          key={component.key}
          index={index}
          component={component}
          catalog={catalog}
          zuordnungen={zuordnungen}
          mode={mode}
          disabled={disabled}
          removable={components.length > 1}
          onChange={(next) =>
            onChange(components.map((candidate) => (candidate.key === next.key ? next : candidate)))
          }
          onRemove={() =>
            onChange(components.filter((candidate) => candidate.key !== component.key))
          }
        />
      ))}
      <button type="button" className="btn-secondary" disabled={disabled} onClick={onAdd}>
        Betrag aufteilen (weitere Komponente)
      </button>
    </div>
  );
}
