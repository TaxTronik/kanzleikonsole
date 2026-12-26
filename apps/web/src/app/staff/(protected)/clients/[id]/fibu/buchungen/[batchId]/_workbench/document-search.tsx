'use client';

// =============================================================================
// Belege finden: geladene filtern, alle durchsuchen (A4)
// Fachkatalog: FIBU-DIENST-001 (ungeprüfter Entwurf)
//
// Das Suchfeld filtert die geladenen Belege beim Tippen. Der Stapel enthält nur die
// neuesten; „In allen Belegen suchen“ fragt über `belegeSuchenAction` nach Titel,
// Referenz und Eingangstag und blättert. Die Suche steht in der Buchungsmaske, ist
// aber kein eigenes Formular: Die Eingabetaste darf die Buchung nicht speichern.
// =============================================================================

import { useId, useState, type KeyboardEvent } from 'react';
import { fmtNumber } from '@/lib/fmt';
import { callAction } from '@/lib/call-action';
import { belegeSuchenAction } from '../../../_aktionen/belege';
import { actionErrorText } from '../../../_components/use-fibu-action';
import { belegname, type Belegtreffer } from './typen';

/** Ohne Suchtext nur die Vorschläge und die neuesten, mit Suchtext eine kurze Liste. */
const OHNE_SUCHE = 5;
const MIT_SUCHE = 20;

type Suchfilter = Readonly<Record<'suche' | 'von' | 'bis', string>>;

interface Fundseite {
  readonly belege: readonly Belegtreffer[];
  readonly seite: number;
  readonly seiten: number;
  /** Filter dieser Treffer; die Felder können sich seither geändert haben. */
  readonly filter: Suchfilter;
}

function DocumentChoices({
  label,
  documents,
  suggested,
  onAssign,
}: {
  label: string;
  documents: readonly Belegtreffer[];
  suggested: (dokumentId: string) => boolean;
  onAssign: (beleg: Belegtreffer) => void;
}) {
  if (documents.length === 0) return null;
  return (
    <ul
      className="max-h-60 divide-y divide-border-subtle overflow-y-auto rounded border border-default"
      aria-label={label}
    >
      {documents.map((beleg) => (
        <li
          key={beleg.dokumentId}
          className="flex items-center justify-between gap-2 px-2 py-1 text-sm"
        >
          <span className="min-w-0 break-words">
            {belegname(beleg)}
            {suggested(beleg.dokumentId) ? (
              <span className="badge-brand ml-2">Vorschlag</span>
            ) : null}
            {beleg.aufteilungen > 0 ? (
              <span className="block text-xs text-muted">
                bereits auf {beleg.aufteilungen} Buchungszeile(n) aufgeteilt
              </span>
            ) : null}
          </span>
          <button
            type="button"
            className="btn-secondary shrink-0"
            aria-label={`Beleg ${beleg.titel} zuordnen`}
            onClick={() => onAssign(beleg)}
          >
            Zuordnen
          </button>
        </li>
      ))}
    </ul>
  );
}

function SearchPages({
  page,
  busy,
  onPage,
}: {
  page: Fundseite;
  busy: boolean;
  onPage: (seite: number) => void;
}) {
  if (page.seiten <= 1) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-secondary">
      <button
        type="button"
        className="btn-secondary"
        disabled={busy || page.seite <= 1}
        onClick={() => onPage(page.seite - 1)}
      >
        Zurück
      </button>
      <span>
        Seite {page.seite} von {page.seiten}
      </span>
      <button
        type="button"
        className="btn-secondary"
        disabled={busy || page.seite >= page.seiten}
        onClick={() => onPage(page.seite + 1)}
      >
        Weiter
      </button>
    </div>
  );
}

/** Suche über alle Belege des Mandanten; das Ergebnis bleibt bis zur nächsten Suche. */
function useDocumentSearch(clientId: string) {
  const [page, setPage] = useState<Fundseite | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function search(filter: Suchfilter, seite: number) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const angaben = Object.entries(filter).filter(([, wert]) => wert.trim() !== '');
    const result = await callAction(() =>
      belegeSuchenAction(clientId, { ...Object.fromEntries(angaben), seite: String(seite) }),
    );
    if (result.ok) setPage({ ...result, filter });
    else setError(actionErrorText(result));
    setBusy(false);
  }
  return { page, error, busy, search };
}

function localMatches(loaded: readonly Belegtreffer[], query: string): readonly Belegtreffer[] {
  const needle = query.trim().toLocaleLowerCase('de-DE');
  if (needle === '') return loaded;
  return loaded.filter((beleg) => belegname(beleg).toLocaleLowerCase('de-DE').includes(needle));
}

/** Umfang der Liste unter dem Suchfeld in Worten. */
function localSummary(query: string, matching: number, visible: number): string {
  if (matching > visible) {
    return `${fmtNumber(matching - visible)} weitere: Bitte die Suche eingrenzen.`;
  }
  if (matching > 0) return '';
  return query.trim() === ''
    ? 'Keine weiteren Belege geladen.'
    : 'Kein geladener Beleg passt zur Suche.';
}

export function DocumentSearch({
  clientId,
  loaded,
  loadedCount,
  total,
  truncated,
  excluded,
  suggested,
  onAssign,
}: {
  clientId: string;
  /** Belege des Stapels mit Titel, Vorschläge zuerst. */
  loaded: readonly Belegtreffer[];
  /** Geladene Belege einschließlich der nicht verfügbaren, von `total`. */
  loadedCount: number;
  total: number;
  truncated: boolean;
  /** Schon zugeordnete Belege. */
  excluded: readonly string[];
  suggested: (dokumentId: string) => boolean;
  onAssign: (beleg: Belegtreffer) => void;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [von, setVon] = useState('');
  const [bis, setBis] = useState('');
  const { page, error, busy, search } = useDocumentSearch(clientId);
  const free = (beleg: Belegtreffer) => !excluded.includes(beleg.dokumentId);
  const matching = localMatches(loaded, query).filter(free);
  const visible = matching.slice(0, query.trim() === '' ? OHNE_SUCHE : MIT_SUCHE);
  // Treffer, die schon in der Liste darüber stehen, kommen nicht doppelt.
  const shown = new Set(visible.map((beleg) => beleg.dokumentId));
  const found = (page?.belege ?? []).filter((beleg) => free(beleg) && !shown.has(beleg.dokumentId));
  const searchAll = () => void search({ suche: query, von, bis }, 1);
  const onEnter = (all: boolean) => (event: KeyboardEvent) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (all) searchAll();
  };
  return (
    <div className="space-y-2">
      <label className="label-sm block" htmlFor={`${id}-query`}>
        Beleg suchen
        <input
          id={`${id}-query`}
          type="search"
          className="input mt-1"
          placeholder="Titel oder Referenz"
          maxLength={200}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onEnter(truncated)}
        />
      </label>
      <DocumentChoices
        label="Belege zur Auswahl"
        documents={visible}
        suggested={suggested}
        onAssign={onAssign}
      />
      <p className="text-xs text-muted" role="status">
        {localSummary(query, matching.length, visible.length)}
      </p>
      <details open={truncated || undefined} className="space-y-2">
        <summary className="cursor-pointer text-xs font-medium text-secondary">
          Ältere Belege suchen
        </summary>
        {truncated ? (
          <p className="text-xs text-secondary">
            Geladen sind die neuesten {fmtNumber(loadedCount)} von {fmtNumber(total)} Belegen.
          </p>
        ) : null}
        <div className="flex flex-wrap items-end gap-2">
          <label className="label-sm" htmlFor={`${id}-from`}>
            Eingang von
            <input
              id={`${id}-from`}
              type="date"
              className="input mt-1"
              value={von}
              max={bis || undefined}
              onChange={(event) => setVon(event.target.value)}
              onKeyDown={onEnter(true)}
            />
          </label>
          <label className="label-sm" htmlFor={`${id}-to`}>
            Eingang bis
            <input
              id={`${id}-to`}
              type="date"
              className="input mt-1"
              value={bis}
              min={von || undefined}
              onChange={(event) => setBis(event.target.value)}
              onKeyDown={onEnter(true)}
            />
          </label>
          <button type="button" className="btn-secondary" disabled={busy} onClick={searchAll}>
            {busy ? 'Sucht…' : 'In allen Belegen suchen'}
          </button>
        </div>
        {error ? (
          <p role="alert" className="alert-error-sm whitespace-pre-line">
            {error}
          </p>
        ) : null}
        {page ? (
          <>
            <DocumentChoices
              label="Gefundene Belege"
              documents={found}
              suggested={suggested}
              onAssign={onAssign}
            />
            {page.belege.length === 0 ? (
              <p className="text-xs text-muted" role="status">
                Keine Belege gefunden. Suchen Sie nach einem Teil des Titels oder einem größeren
                Zeitraum.
              </p>
            ) : null}
            {page.belege.length > 0 && found.length === 0 ? (
              <p className="text-xs text-muted" role="status">
                Die gefundenen Belege stehen schon in der Liste oben oder sind zugeordnet.
              </p>
            ) : null}
            <SearchPages
              page={page}
              busy={busy}
              onPage={(seite) => void search(page.filter, seite)}
            />
          </>
        ) : null}
      </details>
    </div>
  );
}
