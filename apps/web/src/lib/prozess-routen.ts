// Welcher Prozess welchen Weg bedient: eine Liste für proxy.ts, das Trennen der Manifeste
// beim Bauen (scripts/prozesse-trennen.mjs) und die Tests. Node lädt die Datei beim Bauen
// ohne Übersetzung, deshalb nur Typimporte und keine Syntax, die Code erzeugt.
//
// Token-Wege gehören zum Portal: Dort meldet sich niemand aus der Kanzlei an, und Ausweise
// oder Lohnunterlagen fremder Personen kommen nicht in den Prozess mit Kanzleirechten.
// Der Prüflink der Audit-Kette rechnet über die ganze Kanzlei und bleibt deshalb dort.

import type { Prozess } from './prozess';

export interface Prozessweg {
  /** Pfad ohne Schrägstrich am Ende. */
  pfad: string;
  prozess: Prozess | 'beide';
  /** Auch alles darunter. Ohne Angabe gilt nur genau dieser Pfad. */
  unterpfade?: true;
}

export const PROZESSWEGE: readonly Prozessweg[] = [
  { pfad: '/', prozess: 'beide' },
  // Mehr nicht: Next nähme sonst unter `/_next/image` Bilder zum Umrechnen an.
  { pfad: '/_next/static', prozess: 'beide', unterpfade: true },
  { pfad: '/.well-known', prozess: 'beide', unterpfade: true },
  { pfad: '/identity-assets', prozess: 'beide', unterpfade: true },
  { pfad: '/icon.svg', prozess: 'beide' },
  { pfad: '/api/live', prozess: 'beide' },
  { pfad: '/api/health', prozess: 'beide' },
  { pfad: '/api/health/client-ip', prozess: 'beide' },

  { pfad: '/staff', prozess: 'kanzlei', unterpfade: true },
  { pfad: '/api/staff', prozess: 'kanzlei', unterpfade: true },
  { pfad: '/api/health/detail', prozess: 'kanzlei' },
  { pfad: '/api/integrations/n8n', prozess: 'kanzlei', unterpfade: true },
  { pfad: '/api/n8n', prozess: 'kanzlei', unterpfade: true },
  { pfad: '/audit-verify', prozess: 'kanzlei', unterpfade: true },

  { pfad: '/portal', prozess: 'portal', unterpfade: true },
  { pfad: '/api/portal', prozess: 'portal', unterpfade: true },
  { pfad: '/gwg-onboarding', prozess: 'portal', unterpfade: true },
  { pfad: '/payroll/employee', prozess: 'portal', unterpfade: true },
  { pfad: '/poa/sign', prozess: 'portal', unterpfade: true },
];

/** Einträge, auf die der Pfad passt; für einen bekannten Weg genau einer. */
export function prozesswege(pfad: string): Prozessweg[] {
  return PROZESSWEGE.filter(
    (weg) => pfad === weg.pfad || (weg.unterpfade && pfad.startsWith(`${weg.pfad}/`)),
  );
}

/** Zuständiger Prozess oder `null`, wenn kein Eintrag passt. */
export function prozessFuer(pfad: string): Prozess | 'beide' | null {
  return prozesswege(pfad)[0]?.prozess ?? null;
}

/**
 * Pfad zu einem Eintrag der Next-Manifeste (`/staff/(auth)/login/page`), ohne Gruppen und
 * Dateinamen. Platzhalter wie `[id]` bleiben stehen.
 */
export function pfadZuEintrag(eintrag: string): string {
  const teile = eintrag
    .split('/')
    .slice(1, -1)
    .filter((teil) => !/^\(.*\)$/u.test(teil));
  return `/${teile.join('/')}`;
}
