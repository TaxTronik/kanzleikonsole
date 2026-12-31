import { randomInt } from 'node:crypto';

/**
 * Zufälliges Antwortfenster (250–500 ms) der Anmeldewege. Es beginnt beim
 * Aufruf; wer es vor der ersten kontoabhängigen Arbeit startet und vor jeder
 * Rückgabe abwartet, antwortet in allen Zweigen nach derselben Zeit.
 */
export function antiTimingDelay(): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, 250 + randomInt(0, 250)));
}
