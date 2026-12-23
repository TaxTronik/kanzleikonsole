'use client';
// Fachkatalog: CLIENT-OFFBOARDING-001
//
// Dokumentauswahl der Mandatsübergabe. Der Server liefert eine Seite des
// Bestands; die Auswahl bleibt beim Blättern hier im Browser stehen und geht für
// Fassungen anderer Seiten als verstecktes Feld mit in das umgebende Formular.
import { Fragment, useEffect, useReducer, useRef, useState } from 'react';
import Link from 'next/link';
import { DOCUMENT_CLASSIFICATION_LABELS, domainLabel } from '@/lib/domain-labels';
import { fmtDateShort } from '@/lib/fmt';
import {
  HANDOVER_MAX_DOCUMENTS,
  HANDOVER_MAX_TOTAL_MIB,
} from '@/server/mandate-expansion/handover-scope';

const MIB = 1024 * 1024;

export interface Dokumentfassung {
  versionId: string;
  title: string;
  classification: string;
  requiresPayrollAccess: boolean;
  sizeBytes: string;
  retentionUntil: string | null;
  sensibel: boolean;
}

type Ausgewaehlt = Pick<Dokumentfassung, 'versionId' | 'title' | 'sizeBytes'>;

export function DocumentSelection({
  clientId,
  quellstand,
  dokumente,
  freigegeben,
  seite,
  seiten,
}: {
  clientId: string;
  /** Hash des Aktenstands, zu dem diese Seite gehört. */
  quellstand: string;
  dokumente: Dokumentfassung[];
  freigegeben: Array<Ausgewaehlt & { sensibelFreigegeben: boolean }>;
  seite: number;
  seiten: number;
}) {
  const bereich = useRef<HTMLDivElement>(null);
  const [geprueft, setGeprueft] = useState(quellstand);
  const [auswahl, setAuswahl] = useState<ReadonlyMap<string, Ausgewaehlt>>(
    () => new Map(freigegeben.map((f) => [f.versionId, f])),
  );
  const [sensibel, setSensibel] = useState<ReadonlySet<string>>(
    () => new Set(freigegeben.filter((f) => f.sensibelFreigegeben).map((f) => f.versionId)),
  );
  const [, erneutZeigen] = useReducer((stand: number) => stand + 1, 0);

  // Nach dem Speichern setzt das Formular seine Kontrollkästchen zurück; die
  // Auswahl entspricht dann dem gespeicherten Stand und wird wieder angezeigt.
  useEffect(() => {
    const formular = bereich.current?.closest('form');
    formular?.addEventListener('reset', erneutZeigen);
    return () => formular?.removeEventListener('reset', erneutZeigen);
  }, []);

  const waehle = (fassung: Ausgewaehlt, gewaehlt: boolean) =>
    setAuswahl((bisher) => {
      const neu = new Map(bisher);
      if (gewaehlt) neu.set(fassung.versionId, fassung);
      else neu.delete(fassung.versionId);
      return neu;
    });
  const waehleSensibel = (versionId: string, gewaehlt: boolean) =>
    setSensibel((bisher) => {
      const neu = new Set(bisher);
      if (gewaehlt) neu.add(versionId);
      else neu.delete(versionId);
      return neu;
    });

  const aufSeite = new Set(dokumente.map((d) => d.versionId));
  const umfang = [...auswahl.values()].reduce((summe, f) => summe + Number(f.sizeBytes), 0) / MIB;
  const zuGross = auswahl.size > HANDOVER_MAX_DOCUMENTS || umfang > HANDOVER_MAX_TOTAL_MIB;
  const ziel = (nr: number) =>
    `/staff/mandate-expansion/offboarding?${new URLSearchParams({ clientId, seite: String(nr) })}`;

  return (
    <div ref={bereich} className="space-y-3">
      <input type="hidden" name="expectedHash" value={geprueft} />
      {quellstand !== geprueft && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          Die Akte hat sich seit dem Öffnen geändert. Offene Vorgänge und Auswahl erneut prüfen,
          dann{' '}
          <button type="button" className="underline" onClick={() => setGeprueft(quellstand)}>
            den geänderten Stand übernehmen
          </button>
          .
        </p>
      )}
      {[...auswahl.keys()]
        .filter((versionId) => !aufSeite.has(versionId))
        .map((versionId) => (
          <Fragment key={versionId}>
            <input type="hidden" name="versionIds" value={versionId} />
            {sensibel.has(versionId) && (
              <input type="hidden" name="sensitiveVersionIds" value={versionId} />
            )}
          </Fragment>
        ))}
      <p role="status" className="text-sm font-medium">
        {auswahl.size} von höchstens {HANDOVER_MAX_DOCUMENTS} Fassungen ausgewählt ·{' '}
        {umfang.toLocaleString('de-DE', { maximumFractionDigits: 1 })} von höchstens{' '}
        {HANDOVER_MAX_TOTAL_MIB} MiB
      </p>
      {zuGross && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          Die Auswahl ist für ein Übergabepaket zu groß. Bitte einzelne Fassungen abwählen.
        </p>
      )}
      {auswahl.size > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer">Auswahl anzeigen</summary>
          <ul className="mt-2 max-h-60 space-y-1 overflow-y-auto pl-5 list-disc">
            {[...auswahl.values()].map((fassung) => (
              <li key={fassung.versionId}>
                {fassung.title}{' '}
                <button
                  type="button"
                  className="underline"
                  aria-label={`${fassung.title} abwählen`}
                  onClick={() => waehle(fassung, false)}
                >
                  abwählen
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="max-h-96 overflow-y-auto space-y-3">
        {dokumente.length === 0 && (
          <p>Keine sauberen Dokumentfassungen mit den aktuellen Rechten verfügbar.</p>
        )}
        {dokumente.map((d) => (
          <fieldset
            className="border border-default bg-surface-raised rounded-lg p-3 space-y-2"
            key={d.versionId}
          >
            <legend className="px-1 text-sm font-medium">{d.title}</legend>
            <p className="text-xs">
              {domainLabel(DOCUMENT_CLASSIFICATION_LABELS, d.classification)}
              {d.requiresPayrollAccess ? ' · Personalzugriff erforderlich' : ''} ·{' '}
              {Math.ceil(Number(d.sizeBytes) / 1024)} KiB ·{' '}
              {d.retentionUntil
                ? `Aufbewahrung bis ${fmtDateShort(new Date(d.retentionUntil))}`
                : 'Aufbewahrung ohne Produktfrist'}{' '}
              · Fassung {d.versionId}
            </p>
            <label className="flex gap-2">
              <input
                type="checkbox"
                name="versionIds"
                value={d.versionId}
                checked={auswahl.has(d.versionId)}
                onChange={(e) => waehle(d, e.target.checked)}
              />
              <span>Diese Fassung für den oben bestätigten Empfänger freigeben.</span>
            </label>
            {d.sensibel && (
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  name="sensitiveVersionIds"
                  value={d.versionId}
                  checked={sensibel.has(d.versionId)}
                  onChange={(e) => waehleSensibel(d.versionId, e.target.checked)}
                />
                <span>
                  Zusätzliche Freigabe: Schutzbedarf und Herausgabe dieser internen/sensiblen
                  Fassung an diesen Empfänger ausdrücklich geprüft.
                </span>
              </label>
            )}
          </fieldset>
        ))}
      </div>
      {seiten > 1 && (
        <nav aria-label="Dokumentseiten" className="flex items-center gap-4 text-sm">
          {seite > 1 && (
            <Link className="underline" href={ziel(seite - 1)} scroll={false}>
              Vorherige
            </Link>
          )}
          <span>
            Seite {seite} von {seiten}
          </span>
          {seite < seiten && (
            <Link className="underline" href={ziel(seite + 1)} scroll={false}>
              Nächste
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}
