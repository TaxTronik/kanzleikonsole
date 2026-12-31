import type { Instrumentation } from 'next';
import { bedient } from '@/lib/prozess';

/**
 * Start jeder Node-Replica (Next.js ruft register() genau einmal je
 * Serverprozess auf, vor der ersten Anfrage).
 *
 * K-10: Logger und n8n-Emitter des Mail-Pakets werden hier explizit
 * registriert, in jeder Umgebung — nicht mehr als Seiteneffekt eines Imports. Nur für die
 * Kanzlei: Das Portal versendet nichts selbst und lädt den Mailversand nicht.
 *
 * In Produktion bricht der Start ab, wenn das Actions-Manifest nicht zu diesem Prozess
 * gehört (server/prozess-start.ts) oder seine Umgebung nicht zu ihm passt. Beides prüft auch
 * den Start am Einstieg start.mjs vorbei.
 *
 * Erzwingt außerdem die globale Hardware-Policy (nur Produktion, nur Kanzlei). Der
 * Startpfad schreibt ausschließlich den DB-Anker und kontaktiert nicht den
 * externen FIDO-Metadienst; diesen lädt und prüft allein der Worker-Job
 * fido-mds-refresh (P-23), Hardware-Pfade lesen nur den gespeicherten Stand.
 * Scheitert er, beendet sich der Prozess und Docker startet ihn neu.
 *
 * Fachkatalog: ACCESS-TENANT-RLS-001
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;

  if (bedient('kanzlei')) {
    const { registerMailIntegrations } = await import('@/server/n8n/mail-integration');
    registerMailIntegrations();
  }

  if (process.env.NODE_ENV !== 'production') return;
  const { pruefeProzessmanifest } = await import('@/server/prozess-start');
  const rolle = await pruefeProzessmanifest();
  await import('@taxtronik/config');
  if (rolle !== 'kanzlei') return;
  const { initializeHardwareAccessPolicy } = await import('@/server/auth/webauthn');
  // start.ts wartet auf die Datenbank; hier kann sie trotzdem fehlen.
  try {
    await initializeHardwareAccessPolicy();
  } catch (fehler) {
    const { beendeNachStartfehler } = await import('@/server/startfehler');
    beendeNachStartfehler(fehler);
  }
}

/**
 * F-06: Unbehandelte Fehler aus Server Components, Server Actions, Route
 * Handlern und dem Proxy als strukturierte Logzeile mit Request-ID; Next.js
 * schreibt sie sonst nur unstrukturiert auf die Konsole.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { logRequestError } = await import('@/server/log-request-error');
  logRequestError(error, request, context);
};
