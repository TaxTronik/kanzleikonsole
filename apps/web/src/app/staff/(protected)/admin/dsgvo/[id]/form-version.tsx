'use client';

import { useEffect, useRef, useState } from 'react';
import { hasUnsavedInput } from '@/components/form-saved-values';

/**
 * Vergleichswert `expectedUpdatedAt` des Bearbeitungsformulars. Während eines
 * laufenden Auftrags lädt die Seite von selbst neu. Hat dabei jemand anderes die
 * Angaben des Formulars geändert (`savedInput`), bleibt der bisherige Wert stehen,
 * solange eigene Eingaben offen sind: Die Action weist das Speichern dann ab, statt
 * die fremde Änderung zu überschreiben.
 */
export function FormVersion({ updatedAt, savedInput }: { updatedAt: string; savedInput: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [read, setRead] = useState({ updatedAt, savedInput });

  useEffect(() => {
    const form = input.current?.form;
    if (!form) return;
    const markAsRead = () => setRead({ updatedAt, savedInput });
    if (savedInput === read.savedInput || !hasUnsavedInput(form)) markAsRead();
    // Nach dem eigenen Speichern zeigt das Formular wieder die Vorbelegung.
    form.addEventListener('reset', markAsRead);
    return () => form.removeEventListener('reset', markAsRead);
  }, [updatedAt, savedInput, read.savedInput]);

  return <input ref={input} type="hidden" name="expectedUpdatedAt" value={read.updatedAt} />;
}
