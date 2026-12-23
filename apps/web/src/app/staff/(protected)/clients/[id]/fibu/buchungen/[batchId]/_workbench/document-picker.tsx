'use client';

// =============================================================================
// Belege einer Buchung zuordnen (Vorgangsbuchung und manuelle Buchung)
// Fachkatalog: FIBU-POST-BALANCE-001, FIBU-SOURCE-IMPORT-001, FIBU-DIENST-001
// (ungeprüfte Entwürfe)
//
// Belege sind Dokumente der Konsole, die fibu als Referenz kennt
// (`ZuordenbarerBeleg`); den Titel liest die Seite aus der Konsole
// (`belegtitel.ts`). Angeboten werden nur Belege mit Titel, also gebundene, nicht
// gelöschte Dokumente dieses Mandanten. „Zuordnen“ wirkt sofort auf den Entwurf;
// ein zweiter Schritt ging leicht unter (FP-L1-N05). Bestätigt wird beim Speichern:
// fibu teilt jeden Beleg auf die Primärzeilen auf und bestätigt die Zuordnung
// Beleg ↔ Zahlung. Der Stapel enthält nur die neuesten Belege, ältere findet
// `document-search.tsx`. Hochladen und Vorschau sind nicht angebunden (offener
// Punkt seit M4).
// =============================================================================

import { useRef, useState } from 'react';
import { ZUORDNUNG_STAND, text, type Arbeitsposten } from '@taxtronik/fibu-contract/anzeige';
import { DocumentSearch } from './document-search';
import {
  belegname,
  titelVon,
  type Belegtitel,
  type Belegtreffer,
  type ZuordenbarerBeleg,
} from './typen';

type Belegvorschlag = Arbeitsposten['documentMatches'][number];

const NICHT_VERFUEGBAR = 'Beleg nicht verfügbar';
/** Grenze des Vertrags (`documentIds`). */
const BELEGE_HOECHSTENS = 25;

/** Woher die Zuordnung kommt: Kontoabgleich (mit Rechnungsnummer) oder Stand des Vorschlags. */
function herkunft(vorschlag: Belegvorschlag): string {
  if (vorschlag.origin !== 'SETTLEMENT') return text(ZUORDNUNG_STAND, vorschlag.disposition);
  const nummer = vorschlag.invoiceNumber ? ` (Rechnung ${vorschlag.invoiceNumber})` : '';
  return `aus dem Kontoabgleich${nummer}`;
}

function AssignedDocuments({
  selected,
  known,
  matches,
  disabled,
  focusId,
  onRemove,
}: {
  selected: readonly string[];
  known: ReadonlyMap<string, Belegtreffer>;
  matches: ReadonlyMap<string, Belegvorschlag>;
  disabled: boolean;
  /** Eben zugeordneter Beleg: Der Fokus folgt ihm. */
  focusId: { current: string | null };
  onRemove: (dokumentId: string) => void;
}) {
  if (selected.length === 0) {
    return <p className="text-xs text-muted">Noch kein Beleg zugeordnet.</p>;
  }
  return (
    <ul className="space-y-1" aria-label="Zugeordnete Belege">
      {selected.map((dokumentId) => {
        const beleg = known.get(dokumentId);
        const match = matches.get(dokumentId);
        return (
          <li key={dokumentId} className="flex items-center justify-between gap-2 text-sm">
            <span className="min-w-0 break-words">
              {beleg ? belegname(beleg) : NICHT_VERFUEGBAR}
              {match ? <span className="badge-gray ml-2">{herkunft(match)}</span> : null}
            </span>
            {disabled ? null : (
              <button
                type="button"
                className="btn-secondary shrink-0"
                aria-label={`Beleg ${beleg?.titel ?? NICHT_VERFUEGBAR} entfernen`}
                ref={(knopf) => {
                  if (!knopf || focusId.current !== dokumentId) return;
                  focusId.current = null;
                  knopf.focus();
                }}
                onClick={() => onRemove(dokumentId)}
              >
                Entfernen
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function DocumentPicker({
  clientId,
  documents,
  total,
  truncated,
  titel,
  matches: suggestions,
  selected,
  disabled,
  hint,
  legend = 'Belege',
  limit = BELEGE_HOECHSTENS,
  onChange,
}: {
  clientId: string;
  documents: readonly ZuordenbarerBeleg[];
  /** Belege des Mandanten insgesamt; `truncated`: nicht alle sind geladen. */
  total: number;
  truncated: boolean;
  titel: Belegtitel;
  matches: readonly Belegvorschlag[];
  selected: readonly string[];
  disabled: boolean;
  hint: string;
  legend?: string;
  /** Höchstzahl zugeordneter Belege; Vorgabe ist die Grenze einer Buchung. */
  limit?: number;
  onChange: (next: readonly string[]) => void;
}) {
  // Belege aus der Suche, die nicht zu den geladenen gehören: für ihren Titel.
  const [found, setFound] = useState<readonly Belegtreffer[]>([]);
  const focusId = useRef<string | null>(null);
  const fieldset = useRef<HTMLFieldSetElement>(null);
  const matches = new Map(suggestions.map((match) => [match.dokumentId, match]));
  const offen = (dokumentId: string) =>
    matches.has(dokumentId) && matches.get(dokumentId)?.disposition !== 'REJECTED';
  const loaded = documents
    .flatMap((document): Belegtreffer[] => {
      const { dokumentId } = document.beleg;
      const name = titelVon(titel, dokumentId);
      if (name === null) return [];
      return [
        {
          dokumentId,
          titel: name,
          referenz: document.logicalReference,
          aufteilungen: document.allocations,
        },
      ];
    })
    .sort((a, b) => Number(offen(b.dokumentId)) - Number(offen(a.dokumentId)));
  // Ein zugeordneter Beleg kann älter sein als die geladenen; seinen Titel kennt die Seite.
  const zugeordnet = selected.flatMap((dokumentId): Belegtreffer[] => {
    const name = titelVon(titel, dokumentId);
    return name === null ? [] : [{ dokumentId, titel: name, referenz: null, aufteilungen: 0 }];
  });
  const known = new Map(
    [...zugeordnet, ...found, ...loaded].map((beleg) => [beleg.dokumentId, beleg]),
  );
  const full = selected.length >= limit;

  function assign(beleg: Belegtreffer) {
    if (selected.includes(beleg.dokumentId)) return;
    if (!known.has(beleg.dokumentId)) setFound((bisher) => [...bisher, beleg]);
    focusId.current = beleg.dokumentId;
    onChange([...selected, beleg.dokumentId]);
  }

  return (
    <fieldset
      ref={fieldset}
      tabIndex={-1}
      className="min-w-0 space-y-2 rounded border border-default p-3"
    >
      <legend className="px-1 text-sm font-semibold text-primary">{legend}</legend>
      <AssignedDocuments
        selected={selected}
        known={known}
        matches={matches}
        disabled={disabled}
        focusId={focusId}
        onRemove={(dokumentId) => {
          fieldset.current?.focus();
          onChange(selected.filter((entry) => entry !== dokumentId));
        }}
      />
      {!disabled && full && limit === BELEGE_HOECHSTENS ? (
        <p className="text-xs text-secondary">
          Eine Buchung nimmt höchstens {BELEGE_HOECHSTENS} Belege auf.
        </p>
      ) : null}
      {disabled || full ? null : (
        <DocumentSearch
          clientId={clientId}
          loaded={loaded}
          loadedCount={documents.length}
          total={total}
          truncated={truncated}
          excluded={selected}
          suggested={offen}
          onAssign={assign}
        />
      )}
      {disabled ? null : <p className="text-xs text-muted">{hint}</p>}
    </fieldset>
  );
}
