// =============================================================================
// Zeitgesteuertes Nachladen der Seite, solange der Server erreichbar ist.
//
// `router.refresh()` lädt die ganze Seite neu, wenn sein Abruf scheitert. Ein Takt
// ohne Zutun ersetzte die offene Seite dann bei jeder kurzen Netzunterbrechung und
// jedem Neustart der App durch die Fehlerseite des Browsers oder des Proxys.
// Deshalb fragt jeder Takt vorher eine kleine Route der App ab und lässt das
// Nachladen aus, wenn sie nicht antwortet; der nächste Takt versucht es erneut.
// Auch solange jemand tippt, entfällt der Takt.
//
// Kanzlei und Portal haben je eine eigene Route: Bei getrennten Domains reicht der
// Reverse-Proxy nur die Pfade der jeweiligen Oberfläche durch
// (docs/operations/subdomain-trennung.md).
// =============================================================================

import { isUserTyping } from './user-typing';

/** Ohne Sitzung und ohne Datenbankzugriff (`/api/live`). */
export const REACHABILITY_PROBES = {
  staff: '/api/staff/live',
  portal: '/api/portal/live',
} as const;

function reachabilityProbe(): string {
  return window.location.pathname.startsWith('/portal')
    ? REACHABILITY_PROBES.portal
    : REACHABILITY_PROBES.staff;
}

/** Antwortet die App? Eine Fehlerseite des Proxys zählt nicht als Antwort. */
export async function serverReachable(signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(reachabilityProbe(), { cache: 'no-store', signal });
    return response.ok && !signal.aborted;
  } catch {
    return false;
  }
}

export interface ReachableRefresh {
  /** Prüft die Verbindung und lädt danach neu; eine laufende Prüfung wird nicht verdoppelt. */
  tick: () => void;
  /** Bricht eine laufende Prüfung ab; danach lädt nichts mehr neu. */
  stop: () => void;
}

export function createReachableRefresh(refresh: () => void): ReachableRefresh {
  let probe: AbortController | null = null;

  async function refreshAfterProbe(running: AbortController): Promise<void> {
    const reachable = await serverReachable(running.signal);
    if (probe === running) probe = null;
    if (reachable && !isUserTyping()) refresh();
  }

  return {
    tick() {
      if (probe || isUserTyping()) return;
      probe = new AbortController();
      void refreshAfterProbe(probe);
    },
    stop() {
      probe?.abort();
      probe = null;
    },
  };
}
