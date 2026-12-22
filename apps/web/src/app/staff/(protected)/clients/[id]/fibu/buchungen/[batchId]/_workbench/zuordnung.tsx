'use client';

// =============================================================================
// Gesellschafter bzw. Inhaber und Anlagegut einer Buchungszeile (FP-A4-03)
// Fachkatalog: FIBU-EUER-001, FIBU-AFA-001 (ungeprüfte Entwürfe)
//
// fibu weist eine Zeile auf einem Privatkonto ohne Person und auf einem
// Anlagekonto ohne Anlagegut ab. Welches Konto was braucht, sagt
// `noetigeZuordnung` aus @taxtronik/fibu-contract/anzeige (Merkmale im
// Buchungskatalog); auf anderen Konten gibt es kein Feld. Die Listen lädt die
// Seite; ob Person und Anlagegut am Buchungstag gelten, prüft fibu.
// =============================================================================

import { noetigeZuordnung } from '@taxtronik/fibu-contract/anzeige';
import type { Buchungskatalog, Zuordnungen } from './typen';

interface Zeile {
  readonly accountCode: string;
  readonly shareholderId?: string;
  readonly assetId?: string;
}

/** Zeile mit neuer oder ohne Zuordnung (leer: keine). */
function mitZuordnung<Z extends Zeile>(zeile: Z, feld: 'shareholderId' | 'assetId', id: string): Z {
  const next = { ...zeile } as { -readonly [K in keyof Z]: Z[K] };
  if (id === '') delete next[feld];
  else Object.assign(next, { [feld]: id });
  return next;
}

/** Anderes Konto: Die Zuordnung galt nur für das bisherige. */
export function mitKonto<Z extends Zeile>(zeile: Z, accountCode: string): Z {
  return mitZuordnung(mitZuordnung({ ...zeile, accountCode }, 'shareholderId', ''), 'assetId', '');
}

const FELDER = {
  GESELLSCHAFTER: {
    feld: 'shareholderId',
    liste: 'gesellschafter',
    label: 'Gesellschafter bzw. Inhaber',
    leer: 'Für diesen Mandanten ist noch kein Gesellschafter bzw. Inhaber angelegt.',
  },
  ANLAGEGUT: {
    feld: 'assetId',
    liste: 'anlagen',
    label: 'Anlagegut',
    leer: 'Für diesen Betrieb ist noch kein Anlagegut angelegt.',
  },
} as const;

const NICHT_GELADEN = 'Die Liste konnte nicht geladen werden. Bitte laden Sie die Seite neu.';

export function ZuordnungFeld<Z extends Zeile>({
  id,
  zeile,
  catalog,
  zuordnungen,
  disabled,
  zusatz = '',
  onChange,
}: {
  id: string;
  zeile: Z;
  catalog: Buchungskatalog;
  zuordnungen: Zuordnungen;
  disabled: boolean;
  /** Zusatz der Beschriftung, z. B. „Zeile 2“. */
  zusatz?: string;
  onChange: (next: Z) => void;
}) {
  const noetig = noetigeZuordnung(catalog, zeile.accountCode);
  if (noetig === null) return null;
  const { feld, liste, label, leer } = FELDER[noetig];
  const auswahl = zuordnungen[liste];
  const wert = zeile[feld] ?? '';
  const hinweis = auswahl === null ? NICHT_GELADEN : auswahl.length === 0 ? leer : null;
  return (
    <label className="label-sm" htmlFor={id}>
      {label}
      {zusatz}
      <select
        id={id}
        className="input mt-1"
        required
        disabled={disabled}
        value={wert}
        onChange={(event) => onChange(mitZuordnung(zeile, feld, event.target.value))}
      >
        <option value="">bitte wählen</option>
        {wert !== '' && !auswahl?.some((eintrag) => eintrag.id === wert) ? (
          <option value={wert}>bisherige Zuordnung</option>
        ) : null}
        {auswahl?.map((eintrag) => (
          <option key={eintrag.id} value={eintrag.id}>
            {eintrag.name}
          </option>
        ))}
      </select>
      {hinweis ? <span className="mt-1 block text-xs text-muted">{hinweis}</span> : null}
    </label>
  );
}
