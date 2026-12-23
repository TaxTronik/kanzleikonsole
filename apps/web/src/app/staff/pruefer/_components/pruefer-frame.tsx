// =============================================================================
// Rahmen der Prüferansicht (F6, ADR 0016): Mandant, Bereiche, Zustand statt
// Daten, Zeitraumfilter.
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-AUDITOR-ACCESS-001
// (ungeprüfter Entwurf)
//
// Nur Lesen: Die Ansicht hat keine Server-Actions und keine Formulare außer
// dem Abmelden und dem Zeitraumfilter (GET). Jede Seite beginnt mit
// `fibuPrueferSeite(freigabeId)` (server/fibu/seite.ts); fibu prüft bei jedem
// Abruf die Freigabe und protokolliert ihn. Quellstand:
// `pruefer/_components/auditor-frame.tsx` (feat/fibu-modul @ 76ca3380).
// =============================================================================

import Link from 'next/link';
import type { ReactNode } from 'react';
import { ResponsiveSectionNav } from '@/components/responsive-section-nav';
import { FilterForm } from '@/components/filter-form';
import { FibuZustandHinweis } from '@/components/fibu/zustand';
import { fmtNumber } from '@/lib/fmt';
import type { FibuSeitenZustand } from '@/server/fibu/zustand';

export const PRUEFER_BEREICHE = [
  { slug: '', label: 'Übersicht' },
  { slug: 'journal', label: 'Journal' },
  { slug: 'konten', label: 'Konten' },
  { slug: 'belege', label: 'Belege' },
  { slug: 'exporte', label: 'Exporte' },
] as const;

export type PrueferBereich = (typeof PRUEFER_BEREICHE)[number]['slug'];

/** Adresse eines Bereichs der Freigabe, optional mit Suchparametern (leere entfallen). */
export function prueferHref(
  freigabeId: string,
  bereich: string = '',
  suche: Readonly<Record<string, string | undefined>> = {},
): string {
  const basis = `/staff/pruefer/${encodeURIComponent(freigabeId)}`;
  const pfad = bereich ? `${basis}/${bereich}` : basis;
  const params = new URLSearchParams();
  for (const [name, wert] of Object.entries(suche)) if (wert) params.set(name, wert);
  const query = params.toString();
  return query ? `${pfad}?${query}` : pfad;
}

/**
 * Download einer Datei, die fibu für diese Freigabe nennt: ein Beleg unter der ID
 * seines Dokuments, ein Archiv unter der ID des Exports (FP-A3-08).
 */
export function prueferDateiHref(
  freigabeId: string,
  bereich: 'belege' | 'exporte',
  id: string,
): string {
  return `${prueferHref(freigabeId, bereich)}/${encodeURIComponent(id)}`;
}

const LINK =
  'inline-flex items-center rounded px-2 py-1 text-sm text-secondary hover:bg-gray-50 hover:text-primary';
const ACTIVE =
  'inline-flex items-center rounded px-2 py-1 text-sm font-semibold text-primary bg-gray-100';

function Kopf({ titel, lead }: { titel: string; lead?: ReactNode }) {
  return (
    <div className="space-y-2">
      <Link className="back-link" href="/staff/pruefer">
        ← Freigaben
      </Link>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">
        Prüferzugang · nur lesend
      </p>
      <h1 className="page-title">{titel}</h1>
      {lead ? <div className="text-sm text-secondary">{lead}</div> : null}
    </div>
  );
}

export function PrueferFrame({
  freigabeId,
  mandantName,
  bereich,
  titel,
  lead,
  children,
}: {
  freigabeId: string;
  mandantName: string;
  bereich: PrueferBereich;
  titel: string;
  lead?: ReactNode;
  children: ReactNode;
}) {
  const aktuell = PRUEFER_BEREICHE.find((eintrag) => eintrag.slug === bereich)?.label ?? titel;
  return (
    <div className="space-y-6">
      <Kopf titel={`${mandantName}: ${titel}`} lead={lead} />
      <ResponsiveSectionNav label="Bereiche der Prüferansicht" current={aktuell}>
        <div className="flex flex-col gap-1 lg:flex-row lg:flex-wrap lg:gap-x-2">
          {PRUEFER_BEREICHE.map((eintrag) => (
            <Link
              key={eintrag.slug || 'uebersicht'}
              href={prueferHref(freigabeId, eintrag.slug)}
              className={eintrag.slug === bereich ? ACTIVE : LINK}
              aria-current={eintrag.slug === bereich ? 'page' : undefined}
            >
              {eintrag.label}
            </Link>
          ))}
        </div>
      </ResponsiveSectionNav>
      {children}
      <p className="text-xs text-muted">
        Jeder Aufruf dieser Ansicht wird in der Finanzbuchführung protokolliert.
      </p>
    </div>
  );
}

/** Seitenangaben, die fibu zu jeder langen Liste liefert. */
interface Seitenangaben {
  total: number;
  page: number;
  pages: number;
}

/** Zahl aller Einträge und gezeigte Seite, damit niemand eine Seite für den ganzen Bestand hält. */
export function Seitenzahl({
  liste,
  einheit: [eine, mehrere],
}: {
  liste: Seitenangaben;
  /** Einzahl und Mehrzahl der gezählten Einträge. */
  einheit: readonly [string, string];
}) {
  return (
    <p className="text-sm text-secondary">
      {fmtNumber(liste.total)} {liste.total === 1 ? eine : mehrere} · Seite {liste.page} von{' '}
      {Math.max(liste.pages, 1)}
    </p>
  );
}

/** Blättern in einer seitenweisen Liste (FP-A9-08); `hrefFuer` behält den Filter bei. */
export function Blaettern({
  liste,
  bezeichnung,
  hrefFuer,
}: {
  liste: Seitenangaben;
  bezeichnung: string;
  hrefFuer: (seite: string) => string;
}) {
  if (liste.pages <= 1) return null;
  return (
    <nav aria-label={bezeichnung} className="flex gap-3 text-sm">
      {liste.page > 1 ? (
        <Link href={hrefFuer(String(liste.page - 1))}>← Vorherige Seite</Link>
      ) : null}
      {liste.page < liste.pages ? (
        <Link href={hrefFuer(String(liste.page + 1))}>Nächste Seite →</Link>
      ) : null}
    </nav>
  );
}

/** Einstieg gescheitert (nicht eingerichtet, kein Zugriff, Dienst gestört): fester Hinweis. */
export function PrueferZustand({ titel, zustand }: { titel: string; zustand: FibuSeitenZustand }) {
  return (
    <div className="space-y-6">
      <Kopf titel={titel} />
      <FibuZustandHinweis zustand={zustand} />
    </div>
  );
}

/** Zeitraumfilter als GET-Formular (keine Vorbelegung außer dem aktuellen Filter). */
export function ZeitraumFilter({
  action,
  von,
  bis,
  bezeichnung = 'Buchungsdatum von',
}: {
  action: string;
  von?: string;
  bis?: string;
  bezeichnung?: string;
}) {
  return (
    <FilterForm
      werte={[von, bis]}
      className="card flex flex-wrap items-end gap-3 p-4"
      action={action}
    >
      <label className="label">
        {bezeichnung}
        <input className="input mt-1" type="date" name="von" defaultValue={von ?? ''} />
      </label>
      <label className="label">
        bis
        <input className="input mt-1" type="date" name="bis" defaultValue={bis ?? ''} />
      </label>
      <button className="btn-secondary" type="submit">
        Filtern
      </button>
    </FilterForm>
  );
}
