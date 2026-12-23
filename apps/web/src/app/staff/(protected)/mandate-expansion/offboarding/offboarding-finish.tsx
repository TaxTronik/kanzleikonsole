'use client';

// Abschluss des Mandats. Er nimmt die eigene Vorbereitung von der Seite, auch wenn
// danach einzelne Token-Widerrufe unbestätigt sind. Diese Komponente bleibt deshalb
// ohne Vorbereitung eingehängt und zeigt das Ergebnis weiter.

import { useState } from 'react';
import { useActionForm } from '@/components/action-form';
import { FormErrorSummary } from '@/components/form-errors';
import { SavedMessageLine } from '@/components/saved-message';
import { finishOffboardingAction } from '../actions';

export function OffboardingFinish({ draft }: { draft: { id: string; hash: string } | null }) {
  const [sentHash, setSentHash] = useState<string | null>(null);
  const { state, pending, formProps } = useActionForm(finishOffboardingAction, {
    onSend: () => setSentHash(draft?.hash ?? null),
  });
  // Eine Ablehnung gilt nur für den Prüfstand, zu dem sie ergangen ist.
  const result = draft === null || draft.hash === sentHash ? state : null;
  if (!draft && !result) return null;
  return (
    <section className="card p-5 space-y-4">
      <h2 className="font-semibold">3. Gesondert abschließen</h2>
      {result && !result.ok ? (
        <FormErrorSummary
          {...(draft ? {} : { title: 'Das Mandat ist beendet.' })}
          error={result.error}
          fieldErrors={result.fieldErrors}
        />
      ) : null}
      {result?.ok ? (
        <SavedMessageLine shown className="text-sm text-green-700 dark:text-green-400">
          Mandat beendet, Portal gesperrt.
        </SavedMessageLine>
      ) : null}
      {draft ? (
        // key: Die Bestätigung gilt nur für den gespeicherten Prüfstand.
        <form key={draft.hash} className="space-y-4" {...formProps}>
          <input type="hidden" name="id" value={draft.id} />
          <input type="hidden" name="expectedHash" value={draft.hash} />
          <label className="flex gap-2">
            <input type="checkbox" name="confirmed" required />
            Ich habe den gespeicherten Prüfstand und die abgelegten Übergabefassungen abschließend
            geprüft und bestätige das Mandatsende sowie die sofortige Sperrung aller Portalzugänge.
          </label>
          <button className="btn-primary" disabled={pending}>
            {pending ? 'Wird beendet…' : 'Mandat jetzt beenden und Portal sperren'}
          </button>
        </form>
      ) : null}
    </section>
  );
}
