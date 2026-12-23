// =============================================================================
// Anlagenverzeichnis: Filter und Tabelle (F6, C2)
// Fachkatalog: FIBU-DIENST-001 (Konsole); im Dienst FIBU-AFA-001
// (ungeprüfte Entwürfe)
// =============================================================================

import Link from 'next/link';
import { betrag, kalendertag } from '@taxtronik/fibu-contract/anzeige';
import { FilterForm } from '@/components/filter-form';
import { firstListParam, searchTerm, type ListParam } from '@/lib/list-page';
import { fibuHref } from '../_components/pfade';
import { methodeText, nichtAbgezogen, type Anlagegut } from './anlage-angaben';

/** Stände, nach denen sich das Verzeichnis eingrenzen lässt. */
const STAENDE = {
  bestand: {
    text: 'im Bestand',
    passt: (anlage: Anlagegut) => anlage.disposal === null && anlage.retiredAt === null,
  },
  pruefen: {
    text: 'prüfpflichtig',
    passt: (anlage: Anlagegut) => istPruefpflichtig(anlage),
  },
  abgang: { text: 'mit Abgang', passt: (anlage: Anlagegut) => anlage.disposal !== null },
  stillgelegt: { text: 'stillgelegt', passt: (anlage: Anlagegut) => anlage.retiredAt !== null },
} as const;

type Stand = keyof typeof STAENDE;

export interface Anlagenfilter {
  readonly suche?: string | undefined;
  readonly stand?: Stand | undefined;
}

/** Stillgelegte Anlagegüter zählen nirgends mehr mit. */
export function istPruefpflichtig(anlage: Anlagegut): boolean {
  return anlage.eligibilityReviewRequired && anlage.retiredAt === null;
}

export function anlagenfilter(adresse: Readonly<Record<string, ListParam>>): Anlagenfilter {
  const stand = firstListParam(adresse['stand']) ?? '';
  return {
    suche: searchTerm(adresse['suche']) || undefined,
    stand: Object.hasOwn(STAENDE, stand) ? (stand as Stand) : undefined,
  };
}

export function anlagenFiltern(
  anlagen: readonly Anlagegut[],
  { suche = '', stand }: Anlagenfilter,
): readonly Anlagegut[] {
  const gesucht = suche.toLocaleLowerCase('de-DE');
  return anlagen.filter(
    (anlage) =>
      (stand === undefined || STAENDE[stand].passt(anlage)) &&
      `${anlage.inventoryNumber} ${anlage.name}`.toLocaleLowerCase('de-DE').includes(gesucht),
  );
}

export function AnlagenFilterForm({ filter }: { filter: Anlagenfilter }) {
  const { suche = '', stand = '' } = filter;
  return (
    <FilterForm
      werte={[suche, stand]}
      className="card flex flex-wrap items-end gap-3 p-4"
      role="search"
      aria-label="Anlagegüter"
    >
      <label className="label" htmlFor="fibu-assets-query">
        Inventarnummer oder Bezeichnung
        <input
          id="fibu-assets-query"
          name="suche"
          type="search"
          className="input mt-1"
          maxLength={200}
          defaultValue={suche}
        />
      </label>
      <label className="label" htmlFor="fibu-assets-state">
        Stand
        <select id="fibu-assets-state" name="stand" className="input mt-1" defaultValue={stand}>
          <option value="">alle</option>
          {Object.entries(STAENDE).map(([wert, { text }]) => (
            <option key={wert} value={wert}>
              {text}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className="btn-secondary">
        Suchen
      </button>
    </FilterForm>
  );
}

/** Stand eines Anlageguts als Kennzeichen; ohne Besonderheit nichts. */
export function Kennzeichen({ anlage }: { anlage: Anlagegut }) {
  return (
    <span className="flex flex-wrap gap-1">
      {istPruefpflichtig(anlage) ? <span className="badge-yellow">prüfpflichtig</span> : null}
      {nichtAbgezogen(anlage) !== null ? (
        <span className="badge-yellow">AfA früherer Jahre nicht abgezogen</span>
      ) : null}
      {anlage.disposedAt ? (
        <span className="badge-gray">Abgang {kalendertag(anlage.disposedAt)}</span>
      ) : null}
      {anlage.retiredAt ? <span className="badge-gray">stillgelegt</span> : null}
    </span>
  );
}

export function AnlagenTabelle({
  clientId,
  anlagen,
}: {
  clientId: string;
  anlagen: readonly Anlagegut[];
}) {
  return (
    <table className="w-full min-w-[48rem] text-sm">
      <thead>
        <tr className="border-b border-default bg-gray-50">
          <th className="th px-3 py-2">Inventar</th>
          <th className="th px-3 py-2">Bezeichnung</th>
          <th className="th px-3 py-2">Anschaffung</th>
          <th className="th px-3 py-2 text-right">Kosten</th>
          <th className="th px-3 py-2 text-right">AfA berechnet</th>
          <th className="th px-3 py-2 text-right">AfA gebucht</th>
          <th className="th px-3 py-2 text-right">Restbuchwert</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border-subtle">
        {anlagen.map((anlage) => (
          <tr key={anlage.id}>
            <td className="px-3 py-2 font-mono text-xs">{anlage.inventoryNumber}</td>
            <td className="px-3 py-2">
              <Link
                className="text-primary hover:underline"
                href={fibuHref(clientId, `anlagen/${anlage.id}`)}
              >
                {anlage.name}
              </Link>
              <span className="block text-xs text-muted">
                {methodeText(anlage.method)} · {anlage.usefulLifeMonths} Monate ·{' '}
                {anlage.businessUnitName}
              </span>
              <Kennzeichen anlage={anlage} />
            </td>
            <td className="px-3 py-2 tabular-nums">{kalendertag(anlage.acquisitionDate)}</td>
            <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
              {betrag(anlage.acquisitionCost)}
            </td>
            <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
              {betrag(anlage.depreciationTotal)}
            </td>
            <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
              {betrag(anlage.bookedDepreciation)}
            </td>
            <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
              {betrag(anlage.bookValue)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
