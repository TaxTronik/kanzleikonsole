'use client';

import { useEffect, useRef, useState } from 'react';
import { hasUnsavedInput } from '@/components/form-saved-values';

/**
 * Stand der Vorbelegung (`formRevision` aus server/actions/form-revision.ts) als
 * verstecktes Feld. Liefert ein Refresh einen anderen Stand, gilt er erst, wenn
 * jedes Feld ihn auch zeigt. Bei offenen Eingaben bleibt der bisherige stehen: Die
 * Action weist das Speichern dann ab, statt die fremde Änderung zu überschreiben.
 * `result` ist das Ergebnis der Action; deren `revision` gilt sofort, auch wenn der
 * Refresh noch aussteht.
 *
 * `ownState`: Die Felder liegen im State des Formulars, der aus der ersten
 * Vorbelegung stammt. Einen neuen Serverstand zeigen sie nie, also gilt er auch nicht.
 *
 * Das Formular braucht `autoComplete="off"`: Firefox stellt sonst nach dem
 * Neuladen die alten Eingaben zum neuen Stand wieder her.
 */
export function FormRevision({
  revision,
  result,
  ownState = false,
}: {
  revision: string;
  result: { revision?: string } | null;
  ownState?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [read, setRead] = useState(revision);
  const [lastResult, setLastResult] = useState(result);
  if (result !== lastResult) {
    setLastResult(result);
    if (result?.revision) setRead(result.revision);
  }

  useEffect(() => {
    const form = input.current?.form;
    if (!ownState && form && !hasUnsavedInput(form)) setRead(revision);
  }, [ownState, revision]);

  return <input ref={input} type="hidden" name="expectedRevision" value={read} />;
}
