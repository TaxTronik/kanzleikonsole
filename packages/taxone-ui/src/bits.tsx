'use client';

import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Info,
  X,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { keepTabInside, returnFocus } from './modal-focus';
import type {
  BusinessUnit,
  DocumentKind,
  DocumentStatus,
  Finding,
  FindingLevel,
  PageInfo,
} from '@taxone/core/client';

// ----- Status -----------------------------------------------------------------

export function StatusBadge({
  kind,
  status,
  overdue = false,
}: {
  kind: DocumentKind;
  status: DocumentStatus;
  overdue?: boolean;
}) {
  if (status === 'draft') return <span className="badge-gray">Entwurf</span>;
  if (kind === 'cancellation') return <span className="badge-gray">Stornobeleg</span>;
  if (kind === 'offer') {
    if (status === 'accepted') return <span className="badge-green">Angenommen</span>;
    if (status === 'declined') return <span className="badge-gray">Abgelehnt</span>;
    return <span className="badge-brand">Offen</span>;
  }
  if (status === 'paid') return <span className="badge-green">Bezahlt</span>;
  if (status === 'cancelled') return <span className="badge-gray">Storniert</span>;
  return overdue ? (
    <span className="badge-red">Überfällig</span>
  ) : (
    <span className="badge-yellow">Offen</span>
  );
}

export function UnitBadge({ unit }: { unit: BusinessUnit | undefined }) {
  if (!unit) return null;
  return <span className={`tx1-unit tx1-unit-${unit.kind}`}>{unit.shortName}</span>;
}

// ----- Blättern ---------------------------------------------------------------

/**
 * „Seite 2 von 101" mit Zurück und Weiter (TX1-LST-001). Bei nur einer Seite
 * erscheint nichts. `to`: eine Adresse je Seite oder eine Funktion, die sie lädt.
 */
export function Pager({
  info,
  label,
  to,
  disabled = false,
}: {
  info: PageInfo;
  /** Was hier geblättert wird, für Vorleser: „Rechnungen". */
  label: string;
  to: { href: (page: number) => string } | { load: (page: number) => void };
  disabled?: boolean;
}) {
  if (info.pages < 2) return null;
  const step = (page: number, name: string, content: ReactNode) => {
    if (page < 1 || page > info.pages || disabled || 'load' in to) {
      return (
        <button
          type="button"
          className="btn-secondary"
          aria-label={name}
          disabled={disabled || page < 1 || page > info.pages}
          onClick={() => ('load' in to ? to.load(page) : undefined)}
        >
          {content}
        </button>
      );
    }
    return (
      <Link href={to.href(page)} className="btn-secondary" aria-label={name}>
        {content}
      </Link>
    );
  };
  return (
    <nav
      className="flex flex-wrap items-center justify-center gap-3 border-t border-subtle p-3"
      aria-label={`${label} blättern`}
    >
      {step(info.page - 1, 'Eine Seite zurück', <ChevronLeft className="h-4 w-4" aria-hidden />)}
      <p className="text-sm tabular-nums text-muted">
        {`Seite ${fmtCount(info.page)} von ${fmtCount(info.pages)}`}
      </p>
      {step(info.page + 1, 'Eine Seite weiter', <ChevronRight className="h-4 w-4" aria-hidden />)}
    </nav>
  );
}

/** Eine Anzahl mit Punkt bei den Tausendern: „5.001". */
export const fmtCount = (count: number): string => new Intl.NumberFormat('de-DE').format(count);

// ----- Prüfmeldungen ----------------------------------------------------------

const LEVEL_ICON: Record<FindingLevel, LucideIcon> = {
  ok: Check,
  info: Info,
  warning: AlertTriangle,
  error: X,
};

export function LevelIcon({ level }: { level: FindingLevel }) {
  const Icon = LEVEL_ICON[level];
  return (
    <span className={`tx1-check-icon tx1-level-${level}`} aria-hidden>
      <Icon className="h-3.5 w-3.5" strokeWidth={2.6} />
    </span>
  );
}

export function FindingRow({ finding, action }: { finding: Finding; action?: ReactNode }) {
  return (
    // Am schmalen Handy rutscht der Knopf unter den Text, statt ihm die Breite zu nehmen.
    <div className="tx1-check flex-wrap">
      <LevelIcon level={finding.level} />
      <div className="min-w-0 flex-1 basis-40">
        <p className="tx1-check-text">{finding.message}</p>
        {finding.hint ? <p className="tx1-check-hint">{finding.hint}</p> : null}
      </div>
      {action}
    </div>
  );
}

// ----- Schritt-Karte (wie `Stage` im Portal) ---------------------------------

export function Stage({
  num,
  title,
  sub,
  state = 'open',
  action,
  id,
  children,
}: {
  num: number;
  title: string;
  sub?: string;
  state?: 'done' | 'active' | 'open';
  action?: ReactNode;
  id?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className={`card stage ${state} scroll-mt-20`}>
      <div className="stage-head">
        <span className="num" aria-hidden>
          {state === 'done' ? <Check className="h-3.5 w-3.5" /> : num}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="stage-title">{title}</h2>
          {sub ? <p className="stage-sub">{sub}</p> : null}
        </div>
        {action}
      </div>
      <div className="stage-body with-rule">{children}</div>
    </section>
  );
}

// ----- Segmentierte Auswahl ---------------------------------------------------

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<{ value: T; label: ReactNode }>;
  label: string;
}) {
  return (
    <div className="tx1-seg" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

// ----- Leerzustand ------------------------------------------------------------

export function Empty({
  icon: Icon,
  title,
  text,
  action,
}: {
  icon: LucideIcon;
  title: string;
  text?: string;
  action?: ReactNode;
}) {
  return (
    <div className="px-6 py-14 text-center">
      <Icon className="mx-auto mb-3 h-10 w-10 text-disabled" strokeWidth={1.5} aria-hidden />
      {/* Ziel von useStepFocus, wenn nach der letzten Antwort nichts mehr zu fragen ist. */}
      <p className="text-[15px] font-semibold text-primary" data-step-focus="">
        {title}
      </p>
      {text ? <p className="mx-auto mt-1 max-w-sm text-sm text-muted">{text}</p> : null}
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </div>
  );
}

// ----- Fokus beim Schrittwechsel ----------------------------------------------

/** Felder, in denen der Fokus bleibt: Der neue Schritt hat sie selbst fokussiert (autoFocus), oder sie tippt gerade. */
export const KEEPS_FOCUS = 'input, textarea, select, [contenteditable]';

/**
 * Fokus für Frageblöcke, die Schritt für Schritt fragen (Heute, Unterwegs, der
 * Stapel, Fragen zum Kontoauszug). Ohne das verschwindet mit der Antwort der
 * Knopf, der den Fokus hatte: Die neue Frage wird nicht vorgelesen, und Tab
 * beginnt woanders.
 *
 * `key` benennt den Schritt, etwa `${beleg}:${frage}`. Wechselt er, nachdem im
 * Block getippt oder etwas abgeschickt wurde, bekommt die Frage (`.tx1-ask-q`)
 * den Fokus, sonst ein Element mit `data-step-focus` (etwa die Meldung „Der
 * Stapel ist leer"). Nicht beim ersten Laden und nicht, wenn sich der Schritt
 * von selbst ändert (Lesen fertig, Neuladen nach einer Antwort anderswo auf der
 * Seite). Ein Feld im Block behält den Fokus; liegt er außerhalb (Dialog,
 * Kopfleiste), bleibt er dort. Der Vergleich mit dem vorigen Schlüssel hält
 * auch unter StrictMode.
 *
 * Die Rückgabe als `ref` an den Block hängen; zeigt die Ansicht je Schritt
 * einen anderen Block, an jeden davon.
 */
export function useStepFocus<T extends HTMLElement = HTMLElement>(
  key: string | number | null | undefined,
) {
  const box = useRef<T>(null);
  const previous = useRef(key);
  // Gesetzt, wenn im Block getippt oder abgeschickt wurde; gilt bis zum nächsten Wechsel.
  const touched = useRef(false);

  useEffect(() => {
    const mark = (event: Event) => {
      if (event.target instanceof Node && box.current?.contains(event.target))
        touched.current = true;
    };
    // In der Einfangphase: Der Knopf hängt noch im Block, bevor die Antwort ihn entfernt.
    document.addEventListener('click', mark, true);
    document.addEventListener('submit', mark, true);
    return () => {
      document.removeEventListener('click', mark, true);
      document.removeEventListener('submit', mark, true);
    };
  }, []);

  useEffect(() => {
    if (Object.is(previous.current, key)) return;
    previous.current = key;
    if (!touched.current) return;
    touched.current = false;
    const element = box.current;
    if (!element) return;
    const active = document.activeElement;
    if (
      active &&
      active !== document.body &&
      (!element.contains(active) || active.matches(KEEPS_FOCUS))
    )
      return;
    const target =
      element.querySelector<HTMLElement>('.tx1-ask-q') ??
      element.querySelector<HTMLElement>('[data-step-focus]');
    if (!target) return;
    if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
    // Ohne Rollen: Der Block steht schon im Bild, die Seite soll nicht springen.
    target.focus({ preventScroll: true });
  }, [key]);

  return box;
}

// ----- Dialog -----------------------------------------------------------------

export function Dialog({
  open,
  onClose,
  title,
  dismissOnBackdrop = true,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /**
   * Ob ein Klick neben den Dialog ihn schließt. Bei Dialogen mit Eingaben
   * `false`: Ein Tippen daneben verwürfe sonst, was schon eingetragen ist.
   * Kreuz, „Abbrechen" und Escape schließen weiter, ohne Rückfrage.
   */
  dismissOnBackdrop?: boolean;
  children: ReactNode;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  // Der Dialog richtet sich nur beim Öffnen ein, nicht bei jedem neuen `onClose`
  // der aufrufenden Ansicht: Sonst spränge der Fokus beim Tippen aus dem Feld.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  // Wer geöffnet hat, gemerkt schon beim Zeichnen: Ein Feld mit autoFocus nimmt
  // den Fokus beim Einhängen, also vor dem Effekt unten.
  const opener = useRef<Element | null>(null);
  if (!open) opener.current = null;
  else if (!opener.current && typeof document !== 'undefined')
    opener.current = document.activeElement;

  useEffect(() => {
    if (!open) return;
    const node = ref.current;
    const inside = node?.contains(document.activeElement) ?? false;
    const previous = opener.current ?? (inside ? null : document.activeElement);
    // Ein Feld mit autoFocus behält den Fokus; sonst bekommt ihn der Dialog selbst.
    if (!inside) node?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close.current();
      // Tab bleibt im Dialog; die Seite dahinter ist verdeckt.
      keepTabInside(ref.current, event);
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      // Ohne Rollen zurück zum Knopf, der geöffnet hat; ist er inzwischen weg, bleibt es dabei.
      // Hängt der Dialog noch, probt nur der StrictMode das Aufräumen: Der Fokus bleibt, wo er ist.
      if (!node?.isConnected) returnFocus(previous);
    };
  }, [open]);

  if (!open) return null;
  // Der Dialog hängt nicht in der Seite: Eine Karte mit Glas (backdrop-filter)
  // oder Bewegung (transform) wäre sonst der Rahmen für `position: fixed`, und
  // der Hintergrund deckte nur die Karte ab. Das Mandantenportal setzt die
  // Farben der Marke an `.app-shell`; deshalb dorthin, sonst an body. Auf dem
  // Server gibt es kein Ziel, und alle Dialoge beginnen geschlossen.
  if (typeof document === 'undefined') return null;
  const target = document.querySelector('.app-shell') ?? document.body;
  return createPortal(
    <div
      className="tx1-backdrop"
      onMouseDown={(event) => {
        if (dismissOnBackdrop && event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="tx1-dialog relative outline-none"
      >
        <button type="button" className="modal-close" onClick={onClose} aria-label="Schließen">
          <X className="h-4 w-4" />
        </button>
        <h2 id={titleId} className="pr-8 text-lg font-bold text-primary">
          {title}
        </h2>
        <div className="mt-3">{children}</div>
      </div>
    </div>,
    target,
  );
}

// ----- Formularfeld -----------------------------------------------------------

export function Field({
  label,
  hint,
  children,
  className = '',
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="label">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-muted">{hint}</span> : null}
    </label>
  );
}

export function ErrorNote({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="alert-error-sm">
      {message}
    </p>
  );
}
