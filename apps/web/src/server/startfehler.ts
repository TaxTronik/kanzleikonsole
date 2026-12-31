import { log } from './logger';

/**
 * Beendet den Prozess nach einem Fehler in register(). Next.js liefe sonst weiter und
 * beantwortete jede Anfrage mit 500; Docker startet nur beendete Container neu.
 */
export function beendeNachStartfehler(fehler: unknown): never {
  log.fatal({ component: 'start', err: fehler }, 'start: Prozess beendet sich');
  process.exit(1);
}
