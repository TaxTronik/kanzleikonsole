'use client';

// Erfolgsmeldung für Formulare, die die Seite mit dem gespeicherten Stand neu
// aufbaut (`key` mit Revision, weil die Felder eigenen Zustand haben). Im Formular
// selbst verschwände die Meldung mit dem Neuaufbau; sie steht deshalb in der Hülle
// `SavedMessageScope` um das Formular. Deren `key` bezeichnet den Datensatz, damit
// ein anderer Datensatz die Meldung nicht übernimmt. Wechselt die Seite nach einer
// Neuanlage auf den angelegten Datensatz, bezeichnet ihn stattdessen `record`.

import { createContext, useContext, useState, type ReactNode } from 'react';
import type { FormAction } from '@/components/action-form';
import type { ActionResult } from '@/server/actions/types';

type SavedMessage = readonly [
  message: string | null,
  /** `record`: gespeicherter Datensatz, falls er nicht der angezeigte ist (Neuanlage). */
  setMessage: (message: string | null, record?: string) => void,
];

const SavedMessageContext = createContext<SavedMessage | null>(null);

export function SavedMessageScope({ record, children }: { record?: string; children: ReactNode }) {
  const [saved, setSaved] = useState<{ message: string; record?: string } | null>(null);
  const [shown, setShown] = useState(record);
  // Beim Wechsel gilt die Meldung nur noch, wenn sie zum neuen Datensatz gehört.
  if (shown !== record) {
    setShown(record);
    if (saved?.record !== record) setSaved(null);
  }
  const message = saved && saved.record === record ? saved.message : null;
  const setMessage: SavedMessage[1] = (text, savedRecord = record) =>
    setSaved(text === null ? null : { message: text, record: savedRecord });
  return <SavedMessageContext value={[message, setMessage]}>{children}</SavedMessageContext>;
}

/** Meldung der umgebenden Hülle; ohne Hülle ein gewöhnlicher Zustand des Formulars. */
export function useSavedMessage(): SavedMessage {
  const own = useState<string | null>(null);
  return useContext(SavedMessageContext) ?? own;
}

/**
 * Setzt die Meldung, sobald die Action antwortet. Ein Effekt des Formulars liefe
 * nicht mehr, wenn die Antwort die Seite schon neu aufbaut.
 */
export function withSavedMessage<R extends ActionResult>(
  action: FormAction<R>,
  setMessage: SavedMessage[1],
  message: (result: R) => string,
  record?: (result: R) => string | undefined,
): FormAction<R> {
  // Auf dem Server zählt die Action-Referenz selbst (POST-Ziel ohne JavaScript).
  if (typeof window === 'undefined') return action;
  return async (previous, formData) => {
    const result = await action(previous, formData);
    setMessage(result.ok ? message(result) : null, record?.(result));
    return result;
  };
}
