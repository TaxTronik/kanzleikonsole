// =============================================================================
// Belege nach Titel und Tag der Übernahme finden (FP-A9-09, ADR 0016)
// Fachkatalog: FIBU-DIENST-001, FIBU-NACHWEIS-001 (Konsole, ungeprüfte Entwürfe)
//
// Den Titel eines Belegs kennt nur die Konsole. Mit Suchtext kommen die Zeilen deshalb
// aus der eigenen Bindung (`belegeNachTitelTx`) und nicht aus fibu. Wie ein Beleg auf
// Buchungen verteilt ist, weiß nur fibu; dorthin führt „Zuordnung ansehen“ in die Liste.
//
// Den Eingangstag kennt nur fibu. Die Konsole weiß, wann sie die Übernahme vermerkt hat,
// bei Mitternacht oder nach einem Ausfall einen oder mehrere Tage später. Anzeige und
// Filter nennen deshalb diesen Tag, und der Link grenzt nur nach oben ein.
// =============================================================================

import Link from 'next/link';
import { BelegeQuerySchema } from '@taxtronik/fibu-contract';
import { berlinerKalendertag, kalendertag } from '@taxtronik/fibu-contract/anzeige';
import { FilterForm } from '@/components/filter-form';
import { searchTerm, type ListParam } from '@/lib/list-page';
import { fibuHref } from '../_components/pfade';
import { dokumentDownloadHref, dokumentHref, type Titeltreffer } from './dokumente';

export interface Belegfilter {
  readonly suche?: string | undefined;
  /** Eingangstage in Berlin, je einschließlich. */
  readonly von?: string | undefined;
  readonly bis?: string | undefined;
}

/** Filter der Adresse; ein Tag, den es nicht gibt, entfällt. */
export function belegfilter(adresse: Readonly<Record<string, ListParam>>): Belegfilter {
  const tag = (wert: ListParam) => BelegeQuerySchema.shape.von.safeParse(wert).data;
  return {
    suche: searchTerm(adresse['suche']) || undefined,
    von: tag(adresse['von']),
    bis: tag(adresse['bis']),
  };
}

export function DocumentFilter({ filter }: { filter: Belegfilter }) {
  const { suche = '', von = '', bis = '' } = filter;
  return (
    <FilterForm
      werte={[suche, von, bis]}
      className="card flex flex-wrap items-end gap-3 p-4"
      role="search"
      aria-label="Belege"
    >
      <label className="label" htmlFor="fibu-documents-query">
        Titel enthält
        <input
          id="fibu-documents-query"
          name="suche"
          type="search"
          className="input mt-1"
          maxLength={200}
          defaultValue={suche}
        />
      </label>
      <label className="label" htmlFor="fibu-documents-from">
        Eingang von
        <input
          id="fibu-documents-from"
          name="von"
          type="date"
          className="input mt-1"
          defaultValue={von}
        />
      </label>
      <label className="label" htmlFor="fibu-documents-to">
        bis
        <input
          id="fibu-documents-to"
          name="bis"
          type="date"
          className="input mt-1"
          defaultValue={bis}
        />
      </label>
      <button type="submit" className="btn-secondary">
        Suchen
      </button>
      {suche ? (
        <p className="basis-full text-xs text-secondary">
          Bei der Suche nach dem Titel gilt statt des Eingangs der Tag der Übernahme in die Konsole.
          Er kann nach dem Eingang liegen.
        </p>
      ) : null}
    </FilterForm>
  );
}

/** Leere Liste: ohne Filter der Hinweis auf den ersten Schritt, mit Filter der Weg zurück. */
export function NoDocuments({ clientId, gefiltert }: { clientId: string; gefiltert: boolean }) {
  if (!gefiltert) {
    return (
      <p className="px-6 py-10 text-center text-sm text-muted">
        Noch keine Belege erfasst. Belege, die in taxone hochgeladen werden, erscheinen hier, sobald
        die Finanzbuchführung sie angenommen hat.
      </p>
    );
  }
  return (
    <p className="px-6 py-10 text-center text-sm text-muted">
      Keine Belege zu dieser Auswahl.{' '}
      <Link className="underline" href={fibuHref(clientId, 'belege')}>
        Alle Belege anzeigen
      </Link>
    </p>
  );
}

export function TitleMatches({
  clientId,
  treffer,
}: {
  clientId: string;
  treffer: Titeltreffer['treffer'];
}) {
  return (
    <table className="w-full min-w-[40rem] text-sm">
      <thead>
        <tr className="border-b border-default bg-gray-50">
          <th className="th">Beleg</th>
          <th className="th">Übernommen</th>
          <th className="th">Zuordnung</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border-subtle">
        {treffer.map((dokument) => {
          const uebernommen = dokument.angenommenAm
            ? berlinerKalendertag(dokument.angenommenAm)
            : null;
          return (
            <tr key={dokument.id}>
              <td className="px-3 py-2 text-primary">
                <Link className="hover:underline" href={dokumentHref(dokument)}>
                  {dokument.titel}
                </Link>
                <a
                  className="ml-2 text-xs text-secondary underline"
                  href={dokumentDownloadHref(dokument)}
                >
                  Herunterladen
                </a>
              </td>
              <td className="px-3 py-2 tabular-nums text-secondary">
                {uebernommen ? kalendertag(uebernommen) : '–'}
              </td>
              <td className="px-3 py-2">
                {uebernommen ? (
                  <Link
                    className="underline"
                    href={fibuHref(clientId, `belege?bis=${uebernommen}`)}
                  >
                    Zuordnung ansehen
                  </Link>
                ) : (
                  '–'
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
