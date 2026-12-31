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
 * `savedInput`: die gespeicherten Angaben dieses Formulars, wenn der Stand für einen
 * größeren Datensatz gilt. Sind sie unverändert, folgt er auch bei offenen Eingaben.
 *
 * Das Formular braucht `autoComplete="off"` (setzt `useActionForm`): Der Browser stellt
 * sonst nach dem Neuladen die alten Eingaben zum neuen Stand wieder her.
 */
export function FormRevision({
  name = 'expectedRevision',
  revision,
  result,
  ownState = false,
  savedInput,
}: {
  name?: string;
  revision: string;
  result: { revision?: string } | null;
  ownState?: boolean;
  savedInput?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [read, setRead] = useState({ revision, savedInput });
  const [lastResult, setLastResult] = useState(result);
  if (result !== lastResult) {
    setLastResult(result);
    // Was die Action daraus gespeichert hat, zeigt erst der Refresh.
    if (result?.revision) setRead({ revision: result.revision, savedInput: undefined });
  }

  useEffect(() => {
    const form = input.current?.form;
    if (ownState || !form) return;
    const shown = !hasUnsavedInput(form);
    setRead((current) =>
      shown ||
      revision === current.revision ||
      (savedInput !== undefined && savedInput === current.savedInput)
        ? { revision, savedInput }
        : current,
    );
  }, [ownState, revision, savedInput]);

  return <input ref={input} type="hidden" name={name} value={read.revision} />;
}
