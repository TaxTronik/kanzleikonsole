'use client';

// =============================================================================
// GWG-SELF-ONBOARDING-001: Hochladen und Verwerfen von Dateien im Wizard. Läuft
// ein Ausweis-Upload noch, während seine Person entfernt oder verknüpft wird, gibt
// es für die Datei kein Ziel mehr; der Wizard verwirft sie dann.
// =============================================================================

import { useRef, useState } from 'react';
import { discardOnboardingUploadAction, uploadIdImageAction } from './actions';
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL, type IdentitySide } from './wizard-steps';

type OnboardingUploadResult =
  { ok: true; documentId: string; versionId?: string } | { ok: false; error: string };

export async function uploadOnboardingFile(
  token: string,
  file: File,
  kind: 'ID_DOCUMENT' | 'EXTRA',
  personName?: string,
): Promise<OnboardingUploadResult> {
  if (file.size > MAX_UPLOAD_BYTES) {
    return { ok: false, error: `Datei zu groß (max. ${MAX_UPLOAD_LABEL}).` };
  }
  try {
    // F-09: binär als File in FormData statt base64 im Action-Body.
    const upload = new FormData();
    upload.set('file', file);
    const result = await uploadIdImageAction({ token, kind, personName }, upload);
    if (!result.ok || !result.documentId) {
      return { ok: false, error: result.error ?? 'Upload fehlgeschlagen.' };
    }
    return { ok: true, documentId: result.documentId, versionId: result.versionId };
  } catch {
    return {
      ok: false,
      error: 'Upload fehlgeschlagen — bitte Verbindung prüfen und erneut versuchen.',
    };
  }
}

export async function discardOnboardingFile(
  token: string,
  documentId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const result = await discardOnboardingUploadAction({ token, documentId });
    return result.ok
      ? { ok: true }
      : { ok: false, error: result.error ?? 'Datei konnte nicht entfernt werden.' };
  } catch {
    return {
      ok: false,
      error: 'Datei konnte nicht entfernt werden — bitte Verbindung prüfen.',
    };
  }
}

/** Laufende Ausweis-Uploads, höchstens einer je Person und Seite. */
export function useRunningUploads() {
  const tickets = useRef(new Map<string, symbol>());
  const [running, setRunning] = useState<ReadonlySet<string>>(() => new Set());
  const publish = () => setRunning(new Set(tickets.current.keys()));
  return {
    /** Schlüssel `${personId}:${side}` wie bei den Upload-Fehlern. */
    running,
    /** null, solange für diese Seite schon ein Upload läuft. */
    begin(personId: string, side: IdentitySide): symbol | null {
      const key = `${personId}:${side}`;
      if (tickets.current.has(key)) return null;
      const ticket = Symbol(key);
      tickets.current.set(key, ticket);
      publish();
      return ticket;
    },
    /** Beendet den Upload; false, wenn sein Ziel inzwischen entfallen ist. */
    finish(personId: string, side: IdentitySide, ticket: symbol): boolean {
      const key = `${personId}:${side}`;
      if (tickets.current.get(key) !== ticket) return false;
      tickets.current.delete(key);
      publish();
      return true;
    },
    /** Die Seiten erhalten keine Datei aus laufenden Uploads mehr. */
    cancel(personId: string, sides: readonly IdentitySide[] = ['front', 'back']) {
      for (const side of sides) tickets.current.delete(`${personId}:${side}`);
      publish();
    },
  };
}
