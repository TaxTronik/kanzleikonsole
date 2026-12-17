'use client';

// =============================================================================
// Beleg zuordnen (Belegseite der Erfassung)
// Fachkatalog: FIBU-POST-BALANCE-001, FIBU-SOURCE-IMPORT-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380): `DocumentSide`. Belege sind
// Dokumente der Konsole, die fibu als Referenz kennt (`ZuordenbarerBeleg`);
// den Titel liest die Seite aus der Konsole (`belegtitel.ts`). Zur Zuordnung
// angeboten werden nur Belege mit Titel, also sichtbare, nicht gelöschte
// Dokumente dieses Mandanten (wie im Quellstand `deletedAt: null`).
// Zugeordnet wird beim Speichern der Buchung: fibu teilt jeden gewählten Beleg
// auf die Primärzeilen auf und bestätigt die Zuordnung Beleg ↔ Zahlung.
// Vorschläge aus dem Abgleich sind vorausgewählt (`entwurfFuerArbeitsposten`),
// bleiben aber bis zum Speichern unbestätigt. Hochladen und Vorschau sind
// nicht angebunden (offener Punkt seit M4).
// =============================================================================

import { useId, useState } from 'react';
import { ZUORDNUNG_STAND, text, type Arbeitsposten } from '@taxtronik/fibu-contract/anzeige';
import { titelVon, type Belegtitel, type ZuordenbarerBeleg } from './typen';

const NICHT_VERFUEGBAR = 'Beleg nicht verfügbar';

function documentLabel(document: ZuordenbarerBeleg, titel: string): string {
  const reference = document.logicalReference ? ` · ${document.logicalReference}` : '';
  return `${titel}${reference}`;
}

export function DocumentPicker({
  documents,
  titel,
  item,
  selected,
  disabled,
  onChange,
}: {
  documents: readonly ZuordenbarerBeleg[];
  titel: Belegtitel;
  item: Arbeitsposten;
  selected: readonly string[];
  disabled: boolean;
  onChange: (next: readonly string[]) => void;
}) {
  const id = useId();
  const [candidate, setCandidate] = useState('');
  const matches = new Map(item.documentMatches.map((match) => [match.dokumentId, match]));
  const available = documents.filter(
    (document) =>
      !selected.includes(document.beleg.dokumentId) &&
      titelVon(titel, document.beleg.dokumentId) !== null,
  );
  const ordered = [
    ...available.filter((document) => matches.has(document.beleg.dokumentId)),
    ...available.filter((document) => !matches.has(document.beleg.dokumentId)),
  ];
  return (
    <fieldset className="space-y-2 rounded border border-default p-3">
      <legend className="px-1 text-sm font-semibold text-primary">Belege</legend>
      {selected.length === 0 ? (
        <p className="text-xs text-muted">Noch kein Beleg zugeordnet.</p>
      ) : (
        <ul className="space-y-1" aria-label="Zugeordnete Belege">
          {selected.map((dokumentId) => {
            const document = documents.find((entry) => entry.beleg.dokumentId === dokumentId);
            const name = titelVon(titel, dokumentId) ?? NICHT_VERFUEGBAR;
            const match = matches.get(dokumentId);
            return (
              <li key={dokumentId} className="flex items-center justify-between gap-2 text-sm">
                <span className="min-w-0 truncate">
                  {document ? documentLabel(document, name) : name}
                  {match ? (
                    <span className="badge-gray ml-2">
                      {text(ZUORDNUNG_STAND, match.disposition)}
                    </span>
                  ) : null}
                </span>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={disabled}
                  aria-label={`Beleg ${name} entfernen`}
                  onClick={() => onChange(selected.filter((entry) => entry !== dokumentId))}
                >
                  Entfernen
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="label-sm flex-1" htmlFor={`${id}-document`}>
          Beleg zuordnen
          <select
            id={`${id}-document`}
            className="input mt-1"
            value={candidate}
            disabled={disabled || ordered.length === 0}
            onChange={(event) => setCandidate(event.target.value)}
          >
            <option value="">
              {ordered.length === 0 ? 'keine weiteren Belege' : 'Beleg wählen'}
            </option>
            {ordered.map((document) => (
              <option key={document.beleg.dokumentId} value={document.beleg.dokumentId}>
                {matches.has(document.beleg.dokumentId) ? '★ ' : ''}
                {documentLabel(document, titelVon(titel, document.beleg.dokumentId) ?? '')}
                {document.allocations > 0 ? ` (bereits ${document.allocations}× aufgeteilt)` : ''}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="btn-secondary"
          disabled={disabled || candidate === ''}
          onClick={() => {
            onChange([...selected, candidate]);
            setCandidate('');
          }}
        >
          Übernehmen
        </button>
      </div>
      <p className="text-xs text-muted">
        Die Zuordnung wird mit der Buchung gespeichert und bestätigt. ★ = Vorschlag aus dem
        Abgleich.
      </p>
    </fieldset>
  );
}
