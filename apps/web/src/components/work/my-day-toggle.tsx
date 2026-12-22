'use client';

import { useId, useState, useTransition } from 'react';
import { Check, Workflow } from 'lucide-react';
import { callAction } from '@/lib/call-action';
import type { CompletionAction } from './my-day-completion';

/**
 * Erledigen-Haken für Workflow-Schritte in „Mein Tag“ und im Arbeitskorb. Ein
 * Schritt, der erst noch ausgeführt werden muss, bekommt keinen Haken; er wird
 * über den Link der Zeile im Workflow angestoßen.
 */
export function MyDayToggle({
  id,
  completable,
  complete,
}: {
  id: string;
  completable: boolean;
  complete: CompletionAction;
}) {
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, start] = useTransition();
  const errorId = useId();

  function toggle() {
    setDone(true);
    setError(null);
    start(async () => {
      const result = await callAction(() => complete({ id, done: true }));
      if (!result.ok) {
        // Optimistische Darstellung bei Server-/Berechtigungsfehlern
        // zurueckrollen; sonst behauptet der Arbeitskorb eine Erledigung, die
        // nie persistiert wurde.
        setDone(false);
        setError(result.error ?? 'Aufgabe konnte nicht erledigt werden.');
      }
    });
  }

  if (!completable) {
    return (
      <span
        className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center text-muted"
        title="Erst im Workflow ausführen"
      >
        <Workflow className="h-4 w-4" aria-hidden="true" />
        <span className="sr-only">Erst im Workflow ausführen</span>
      </span>
    );
  }

  return (
    <span className="mt-0.5 shrink-0">
      <button
        type="button"
        onClick={toggle}
        disabled={isPending || done}
        className={
          done
            ? 'w-6 h-6 rounded border-2 border-emerald-600 bg-emerald-600 text-white flex items-center justify-center'
            : 'w-6 h-6 rounded border-2 border-strong hover:border-emerald-600'
        }
        aria-label="Als erledigt markieren"
        aria-describedby={error ? errorId : undefined}
        title="Als erledigt markieren"
      >
        {done && <Check className="h-3 w-3" />}
      </button>
      {error && (
        <span id={errorId} role="alert" className="mt-1 block w-24 text-[11px] text-red-700">
          {error}
        </span>
      )}
    </span>
  );
}
