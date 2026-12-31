// Gemeinsamer Zustand der ersetzten Umgebung (umgebung.ts); ohne weitere Importe.

import type { PortalSession } from '@/server/auth/portal';
import type { StaffSession } from '@/server/auth/staff';

export interface Wirkung {
  art: 'http' | 'warteschlange' | 'object-store' | 'mail' | 'sitzungswiderruf';
  ziel: string;
}

export const welt = {
  sitzung: null as StaffSession | null,
  /** Sitzung eines Prüferkontos; `staffAuth` weist es ab. */
  pruefersitzung: null as StaffSession | null,
  /** Sitzung eines Mandantenkontakts im Portal. */
  portalsitzung: null as PortalSession | null,
  /** Wirkungen nach außen seit Beginn des Aufrufs. */
  wirkungen: [] as Wirkung[],
  /** Fehler, die die Anwendung nur protokolliert; für die Meldung der Gegenprobe. */
  fehler: [] as string[],
  /** Antwort der Dienste fibu, tcms und anderer; je Fall ersetzbar. */
  http: null as ((url: string, init?: RequestInit) => Response | Promise<Response>) | null,
  /** Inhalt des Object Stores je `bucket/schluessel`. */
  objekte: new Map<string, Uint8Array>(),
};
