// =============================================================================
// Quer rollbarer Kasten für breite Tabellen der Finanzbuchführung (F6), ohne
// Server-Abhängigkeit.
//
// Der Kasten nimmt selbst den Fokus: Mit den Pfeiltasten erreicht man auch die
// Spalten außerhalb des Bildes, selbst wenn die Tabelle weder Links noch
// Schaltflächen enthält (WCAG 2.1.1). Mit `labelledBy` ist er der Abschnitt zur
// genannten Überschrift, mit `label` eine benannte Gruppe in einem Abschnitt.
// =============================================================================

import type { ReactNode } from 'react';

const ROLLT =
  'overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600';

export function Rollbereich({
  className = '',
  children,
  ...name
}: ({ labelledBy: string } | { label: string }) & { className?: string; children: ReactNode }) {
  const klasse = `${className} ${ROLLT}`.trim();
  if ('labelledBy' in name) {
    return (
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Tastaturzugriff auf Spalten außerhalb des Bildes.
      <section className={klasse} aria-labelledby={name.labelledBy} tabIndex={0}>
        {children}
      </section>
    );
  }
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Tastaturzugriff auf Spalten außerhalb des Bildes.
    <div className={klasse} role="group" aria-label={name.label} tabIndex={0}>
      {children}
    </div>
  );
}
