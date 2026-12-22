// =============================================================================
// Antwort, wenn der Objektspeicher eine Datei nicht liefert (F-05).
//
// Störung (Speicher nicht erreichbar, Objekt fehlt): 503 mit dem Hinweis, es
// später erneut zu versuchen. Weicht die gespeicherte Datei von der gebundenen
// Fassung ab (R-05), hilft Warten nicht: 502 mit eigener Meldung. Die Ursache
// steht nur im Log. Aufrufer haben Zugriff und Freigabe vorher geprüft.
// =============================================================================

import { NextResponse } from 'next/server';
import { StoredObjectError } from '@taxtronik/storage/errors';
import { ActionError } from '@/server/actions/action-error';
import { log } from '@/server/logger';

export const STORAGE_UNAVAILABLE_MESSAGE =
  'Die Datei ist derzeit nicht abrufbar. Bitte versuchen Sie es später erneut.';
const STORAGE_INTEGRITY_MESSAGE =
  'Die gespeicherte Datei weicht von der hinterlegten Fassung ab und wird nicht ausgeliefert.';

/** Herkunft fürs Log: Komponente und IDs, keine Dateinamen oder Personendaten. */
export interface StorageFailureSource {
  component: string;
  [id: string]: string | null | undefined;
}

function logFailure(error: unknown, source: StorageFailureSource): void {
  log.error(
    {
      ...source,
      errName: error instanceof Error ? error.name : typeof error,
      err: error instanceof Error ? error.message : String(error),
    },
    'Objektspeicher: Datei nicht lesbar',
  );
}

/** Feste JSON-Antwort eines Download-Handlers; protokolliert die Ursache. */
export function storageFailureResponse(error: unknown, source: StorageFailureSource): NextResponse {
  logFailure(error, source);
  const integrity = error instanceof StoredObjectError && error.integrityViolation;
  return NextResponse.json(
    integrity
      ? { error: 'storage_integrity', message: STORAGE_INTEGRITY_MESSAGE }
      : { error: 'storage_unavailable', message: STORAGE_UNAVAILABLE_MESSAGE },
    {
      status: integrity ? 502 : 503,
      headers: { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' },
    },
  );
}

/** Störung in einer Server Action oder einem gemeinsamen Lesehelfer. */
export class StorageUnavailableError extends ActionError {
  constructor(error: unknown, source: StorageFailureSource) {
    super(STORAGE_UNAVAILABLE_MESSAGE);
    this.name = 'StorageUnavailableError';
    this.cause = error;
    logFailure(error, source);
  }
}

/**
 * Lesefehler einer Server Action: Ein `StoredObjectError` hat dort schon seine
 * eigene Meldung (toActionError), jede andere Ursache ist eine Störung.
 */
export function storageReadError(error: unknown, source: StorageFailureSource): Error {
  return error instanceof StoredObjectError ? error : new StorageUnavailableError(error, source);
}
