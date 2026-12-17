// =============================================================================
// Rahmen der fibu-Seiten eines Mandanten (F6, ADR 0016): Rücklink, Titel,
// Bereichsnavigation, Zustand statt Daten.
// Fachkatalog: FIBU-AKTEUR-001
//
// Bereiche wie im Quellstand (feat/fibu-modul @ 76ca3380: Übersicht, Buchungen,
// Konten, Belege, Anlagen, Steuern, Jahresabschluss, Prüfung, Einstellungen).
// Jede Seite beginnt mit `fibuMandantSeite(id)` (server/fibu/seite.ts); ist
// fibu nicht eingerichtet, der Zugriff verweigert oder der Dienst gestört,
// zeigt der Rahmen den festen Hinweis statt Daten (`FibuMandantZustand`).
// Rechte für Bedienelemente kommen aus der Akteursbestätigung (`rechte`,
// `ltg`), dieselben, die fibu prüft; maßgeblich bleibt der Dienst. Der Rahmen
// hält die Rückmeldungen der Aktionen über das Neuladen hinweg
// (`feedback-scope.tsx`).
// =============================================================================

import Link from 'next/link';
import type { ReactNode } from 'react';
import type { FibuAkteurAngaben } from '@taxtronik/fibu-client';
import { ResponsiveSectionNav } from '@/components/responsive-section-nav';
import { FibuZustandHinweis } from '@/components/fibu/zustand';
import type { FibuSeitenZustand } from '@/server/fibu/zustand';
import { FibuFeedbackScope } from './feedback-scope';

export const FIBU_SECTIONS = [
  { slug: '', label: 'Übersicht' },
  { slug: 'buchungen', label: 'Buchungen' },
  { slug: 'konten', label: 'Konten' },
  { slug: 'belege', label: 'Belege' },
  { slug: 'anlagen', label: 'Anlagen' },
  { slug: 'steuern', label: 'Steuern' },
  { slug: 'jahresabschluss', label: 'Jahresabschluss' },
  { slug: 'pruefung', label: 'Prüfung' },
  { slug: 'einstellungen', label: 'Einstellungen' },
] as const;

export type FibuSection = (typeof FIBU_SECTIONS)[number]['slug'];

export function fibuHref(clientId: string, section: FibuSection | string = ''): string {
  const base = `/staff/clients/${encodeURIComponent(clientId)}/fibu`;
  return section ? `${base}/${section}` : base;
}

/** Rechte der handelnden Person in fibu, wie sie in der Akteursbestätigung stehen. */
export interface FibuRechte {
  /** Buchen (FIBU_BOOK). */
  readonly book: boolean;
  /** Festschreiben (FIBU_POST). */
  readonly post: boolean;
  /** Verwalten (FIBU_ADMIN). */
  readonly admin: boolean;
  /** Leitung (ADMIN/PARTNER): Ausnahme im Vier-Augen-Prinzip. */
  readonly lead: boolean;
  /** Irgendein fibu-Recht. */
  readonly any: boolean;
}

export function fibuRechte(akteur: FibuAkteurAngaben): FibuRechte {
  const rechte = new Set(akteur.rechte ?? []);
  const book = rechte.has('buchen');
  const post = rechte.has('festschreiben');
  const admin = rechte.has('verwalten');
  return { book, post, admin, lead: akteur.ltg === true, any: book || post || admin };
}

const LINK =
  'inline-flex items-center rounded px-2 py-1 text-sm text-secondary hover:bg-gray-50 hover:text-primary';
const ACTIVE =
  'inline-flex items-center rounded px-2 py-1 text-sm font-semibold text-primary bg-gray-100';

export function FibuFrame({
  clientId,
  clientName,
  section,
  title,
  lead,
  actions,
  children,
}: {
  clientId: string;
  clientName: string;
  section: FibuSection;
  title: string;
  lead?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const current = FIBU_SECTIONS.find((entry) => entry.slug === section)?.label ?? title;
  return (
    <div className="max-w-7xl space-y-6 p-4 sm:p-8">
      <div className="space-y-2">
        <Link className="back-link" href={`/staff/clients/${encodeURIComponent(clientId)}`}>
          ← {clientName}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">
              Finanzbuchführung
            </p>
            <h1 className="page-title">{title}</h1>
            {lead ? <div className="mt-1 text-sm text-secondary">{lead}</div> : null}
          </div>
          {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
        </div>
      </div>
      <ResponsiveSectionNav label="Bereiche der Finanzbuchführung" current={current}>
        <div className="flex flex-col gap-1 lg:flex-row lg:flex-wrap lg:gap-x-2">
          {FIBU_SECTIONS.map((entry) => (
            <Link
              key={entry.slug || 'overview'}
              href={fibuHref(clientId, entry.slug)}
              className={entry.slug === section ? ACTIVE : LINK}
              aria-current={entry.slug === section ? 'page' : undefined}
            >
              {entry.label}
            </Link>
          ))}
        </div>
      </ResponsiveSectionNav>
      <FibuFeedbackScope>{children}</FibuFeedbackScope>
    </div>
  );
}

/**
 * Seite ohne Daten aus fibu: Einstieg gescheitert (nicht eingerichtet, kein
 * Zugriff, Dienst gestört). Ohne Mandantendaten der Konsole, wenn der Einstieg
 * schon vor dem Mandanten scheiterte.
 */
export function FibuMandantZustand({
  clientId,
  clientName,
  section,
  title,
  zustand,
}: {
  clientId: string;
  clientName?: string;
  section: FibuSection;
  title: string;
  zustand: FibuSeitenZustand;
}) {
  if (clientName === undefined) {
    return (
      <div className="max-w-7xl space-y-6 p-4 sm:p-8">
        <div className="space-y-2">
          <Link className="back-link" href={`/staff/clients/${encodeURIComponent(clientId)}`}>
            ← Zurück zum Mandanten
          </Link>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
            Finanzbuchführung
          </p>
          <h1 className="page-title">{title}</h1>
        </div>
        <FibuZustandHinweis zustand={zustand} />
      </div>
    );
  }
  return (
    <FibuFrame clientId={clientId} clientName={clientName} section={section} title={title}>
      <FibuZustandHinweis zustand={zustand} />
    </FibuFrame>
  );
}

/** Hinweis statt Daten: kein fibu-Recht. */
export function FibuNoPermission() {
  return (
    <p className="alert-warning leading-relaxed" role="status">
      Für die Finanzbuchführung fehlt Ihnen ein Recht (Buchen, Festschreiben oder Verwalten). Die
      Leitung vergibt es in der Benutzerverwaltung.
    </p>
  );
}

/** Hinweis statt Daten: Buchhaltung des Mandanten noch nicht eingerichtet. */
export function FibuNotSetUp({ clientId }: { clientId: string }) {
  return (
    <p className="alert-info leading-relaxed" role="status">
      Für diesen Mandanten ist noch keine Buchhaltung eingerichtet.{' '}
      <Link className="underline underline-offset-2" href={fibuHref(clientId)}>
        Zur Einrichtung
      </Link>
    </p>
  );
}

/** Kennzeichnung ungeprüfter Fachregeln (alle Regeln des Bereichs buchfuehrung). */
export function FibuDraftNotice() {
  return (
    <p className="text-xs text-muted">
      Die Regeln der Finanzbuchführung sind ungeprüfte fachliche Entwürfe. Jede steuerliche
      Entscheidung bleibt beim Berufsträger.
    </p>
  );
}
