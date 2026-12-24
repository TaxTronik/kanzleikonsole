'use client';

// =============================================================================
// Journal des Stapels: alle Buchungen mit Soll- und Habenzeilen
// Fachkatalog: FIBU-POST-BALANCE-001, FIBU-POST-IMMUTABLE-001,
// FIBU-JOURNAL-NUMBER-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380): `BatchEntriesWithoutTransaction`
// und die Buchungsliste des Stapels. Festgeschriebene Buchungen tragen ihre
// Journalnummer und lassen sich nur stornieren; ein Storno verweist auf das
// Original, die Neubuchung auf das stornierte Original
// (`correctionOfEntryId`). Sie steht am Storno, auch nach dessen Festschreiben: fibu
// nimmt sie weiter an, und ohne sie fehlte der Vorgang für immer. Gelöscht werden im Entwurf nur manuelle Buchungen
// (ohne Transaktion, keine Systembuchung); Buchungen einer Transaktion löscht
// der Buchungseditor.
// =============================================================================

import {
  betrag,
  centAus,
  EUER_ERFASSUNG,
  kalendertag,
  LEER,
  text,
  type BuchungSicht,
} from '@taxtronik/fibu-contract/anzeige';
import { Rollbereich } from '@/components/fibu/rollbereich';
import type { Buchungskatalog } from './typen';

/** DATEV-Steuerschlüssel (Ziffern) als „BU“, sonst die Bezeichnung der Steuerregel. */
function TaxCode({ code, taxRules }: { code: string; taxRules: Buchungskatalog['taxRules'] }) {
  if (/^\d+$/.test(code)) return <span className="badge-gray ml-1">BU {code}</span>;
  const label = taxRules.find((rule) => rule.code === code)?.label ?? code;
  return <span className="block text-xs text-muted">Steuer: {label}</span>;
}

/** Betrag einer Journalzeile; null bleibt leer (Soll oder Haben). */
function zeilenbetrag(wert: string): string {
  return centAus(wert) === 0 ? '' : betrag(wert);
}

export interface EntryActions {
  readonly canEdit: boolean;
  readonly canReverse: boolean;
  readonly onDelete: (entry: BuchungSicht) => void;
  readonly onReverse: (entry: BuchungSicht) => void;
  readonly onCorrect: (entry: BuchungSicht) => void;
}

function EntryFlags({ entry }: { entry: BuchungSicht }) {
  return (
    <span className="flex flex-wrap gap-1">
      {entry.reversalOfId ? <span className="badge-purple">Storno</span> : null}
      {entry.reversedById ? <span className="badge-gray">storniert</span> : null}
      {entry.correctionOfId ? <span className="badge-brand">Neubuchung</span> : null}
      {entry.systemTransit ? <span className="badge-gray">Systembuchung</span> : null}
      {entry.documents.length > 0 ? (
        <span className="badge-green">{entry.documents.length} Beleg(e)</span>
      ) : null}
    </span>
  );
}

function EntryButtons({
  entry,
  posted,
  actions,
}: {
  entry: BuchungSicht;
  posted: boolean;
  actions: EntryActions;
}) {
  const manual = entry.workItemId === null && !entry.systemTransit;
  return (
    <span className="flex flex-wrap justify-end gap-1">
      {!posted && actions.canEdit && manual ? (
        <button type="button" className="btn-secondary" onClick={() => actions.onDelete(entry)}>
          Löschen
        </button>
      ) : null}
      {posted && actions.canReverse && !entry.reversedById && !entry.reversalOfId ? (
        <button
          type="button"
          className="btn-danger-outline whitespace-nowrap"
          onClick={() => actions.onReverse(entry)}
        >
          Stornieren …
        </button>
      ) : null}
      {actions.canEdit && entry.reversalOfId ? (
        <button
          type="button"
          className="btn-secondary whitespace-nowrap"
          onClick={() => actions.onCorrect(entry)}
        >
          Neubuchung erfassen
        </button>
      ) : null}
    </span>
  );
}

export function EntriesTable({
  entries,
  posted,
  taxRules,
  actions,
}: {
  entries: readonly BuchungSicht[];
  posted: boolean;
  taxRules: Buchungskatalog['taxRules'];
  actions: EntryActions;
}) {
  if (entries.length === 0) return null;
  return (
    <Rollbereich labelledBy="fibu-journal-title" className="card relative">
      <h3 id="fibu-journal-title" className="px-4 pt-4 text-base font-semibold text-primary">
        Journal des Stapels
      </h3>
      <table className="mt-2 w-full min-w-[60rem] text-sm">
        <thead>
          <tr className="border-b border-default bg-gray-50">
            <th className="th">Nr.</th>
            <th className="th">Datum</th>
            <th className="th">Beleg</th>
            <th className="th">Text</th>
            <th className="th">Konto</th>
            <th className="th text-right">Soll</th>
            <th className="th text-right">Haben</th>
            <th className="th">
              <span className="sr-only">Aktionen</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border-subtle">
          {entries.map((entry) =>
            entry.lines.map((line, index) => (
              <tr key={line.id} className={index === 0 ? '' : 'border-t-0'}>
                <td className="px-3 py-1 tabular-nums">
                  {index === 0 ? (entry.journalNumber ?? LEER) : ''}
                </td>
                <td className="px-3 py-1 tabular-nums">
                  {index === 0 ? kalendertag(entry.postingDate) : ''}
                </td>
                <td className="px-3 py-1 font-mono text-xs">
                  {index === 0 ? entry.reference : ''}
                </td>
                <td className="px-3 py-1">
                  {index === 0 ? (
                    <span className="space-y-1">
                      <span className="block text-primary">{entry.description}</span>
                      <span className="block text-xs text-muted">
                        EÜR: {text(EUER_ERFASSUNG, entry.euerRecognitionRule)}
                      </span>
                      <EntryFlags entry={entry} />
                    </span>
                  ) : (
                    <span className="text-xs text-muted">{line.description ?? ''}</span>
                  )}
                </td>
                <td className="px-3 py-1">
                  <span className="font-mono">{line.accountCode}</span>{' '}
                  <span className="text-xs text-muted">{line.accountName}</span>
                  {line.taxCode ? <TaxCode code={line.taxCode} taxRules={taxRules} /> : null}
                </td>
                <td className="whitespace-nowrap px-3 py-1 text-right tabular-nums">
                  {zeilenbetrag(line.debit)}
                </td>
                <td className="whitespace-nowrap px-3 py-1 text-right tabular-nums">
                  {zeilenbetrag(line.credit)}
                </td>
                <td className="px-3 py-1">
                  {index === 0 ? (
                    <EntryButtons entry={entry} posted={posted} actions={actions} />
                  ) : null}
                </td>
              </tr>
            )),
          )}
        </tbody>
      </table>
    </Rollbereich>
  );
}
