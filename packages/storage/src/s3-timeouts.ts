// =============================================================================
// Zeitlimits der S3-Verbindungen, ohne ENV und ohne Client.
//
// Das AWS-SDK wartet von sich aus unbegrenzt: Nimmt der Object Store Verbindungen an,
// antwortet aber nicht, hängt der Aufruf für immer. `connectionTimeout` begrenzt den
// Verbindungsaufbau, `socketTimeout` die Zeit ohne jede Übertragung; eine langsame, aber
// laufende Übertragung bricht nicht ab.
// =============================================================================

import type { Socket } from 'node:net';
import type { Readable } from 'node:stream';

/** Webprozesse: Ein Browser wartet und belegt so lange seinen Platz am Reverse Proxy. */
export const S3_TIMEOUTS = { connectionTimeout: 5_000, socketTimeout: 5_000 } as const;

/** Worker und Werkzeuge: Eine langsame Platte darf Ablage und Aufräumen nicht scheitern lassen. */
export const S3_HINTERGRUND_TIMEOUTS = { connectionTimeout: 5_000, socketTimeout: 30_000 } as const;

/** So lange darf ein Empfänger zwischen zwei Abnahmen pausieren. */
export const RECEIVER_PAUSE_LIMIT = 10 * 60_000;

/**
 * Für Objekte, die unmittelbar an einen Empfänger durchgereicht werden: Nimmt er länger nichts
 * ab (angehaltener oder langsamer Download), ruht auch die Verbindung zum Object Store, und
 * `socketTimeout` bräche den Download ab. Solange `body` nicht abgeholte Bytes hält, beginnt
 * es deshalb immer wieder neu, längstens `RECEIVER_PAUSE_LIMIT` nach der letzten Abnahme.
 *
 * Der Aufrufer meldet jede Abnahme über die zurückgegebene Funktion. Ohne Abnahme gilt nur
 * `socketTimeout`: HEAD-Anfragen und früh getrennte Browser lesen die Antwort nie, und jede
 * offen gebliebene Verbindung fehlte dem Client (höchstens 50) bis zum Neustart.
 */
export function ignoreReceiverPauses(
  body: Readable & { socket?: Socket | null },
  {
    socketTimeout = S3_TIMEOUTS.socketTimeout,
    pauseLimit = RECEIVER_PAUSE_LIMIT,
  }: { socketTimeout?: number; pauseLimit?: number } = {},
): () => void {
  const { socket } = body;
  let pausedUntil = 0;
  if (socket) {
    const restart = setInterval(() => {
      // Bei einer schon ganz empfangenen Antwort schließt nur die Verbindung, nicht der Body.
      if (socket.destroyed) clearInterval(restart);
      if (body.readableLength === 0 || Date.now() >= pausedUntil) return;
      if (socket.timeout) socket.setTimeout(socket.timeout);
    }, socketTimeout / 3).unref();
    body.once('close', () => clearInterval(restart));
  }
  return () => {
    pausedUntil = Date.now() + pauseLimit;
  };
}

/** Sicherung und Wiederherstellung: Der Abschluss eines großen Uploads darf dauern. */
export const S3_BACKUP_TIMEOUTS = { connectionTimeout: 5_000, socketTimeout: 120_000 } as const;
