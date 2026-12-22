'use client';

// Lohnformulare: gemeinsame Formularhülle (components/action-form.tsx) mit der
// Ausgabe von Ergebnislink und Arbeitnehmerlink. Scheitert ein Upload nach dem
// Anlegen des Journals, nennt die Action dessen Kennung (`pendingId`); der
// nächste Versuch führt diesen Vorgang fort, statt einen neuen anzulegen.

import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useActionForm } from '@/components/action-form';
import { ACTION_UNCONFIRMED, callAction } from '@/lib/call-action';

export type PayrollActionResult = {
  ok: boolean;
  error?: string;
  message?: string;
  link?: string;
  pendingId?: string;
};

export function PayrollActionForm({
  action,
  label,
  children,
  resumeId,
  afterSuccess,
  onSuccess,
}: {
  action: (data: FormData) => Promise<PayrollActionResult>;
  label: string;
  children: ReactNode;
  resumeId?: string;
  /** `keep` nur, wenn jedes Feld einen gespeicherten Wert zeigt (components/action-form.tsx). */
  afterSuccess?: 'reset' | 'keep';
  onSuccess?: () => void;
}) {
  const router = useRouter();
  const {
    state: result,
    pending,
    formProps,
  } = useActionForm<PayrollActionResult>(
    async (previous, data) => {
      const next = await callAction(() => action(data));
      // Ohne Antwort bleibt der angefangene Upload der zuletzt gemeldete.
      return next.error === ACTION_UNCONFIRMED ? { ...next, pendingId: previous?.pendingId } : next;
    },
    { afterSuccess, onSuccess: () => (onSuccess ? onSuccess() : router.refresh()) },
  );
  return (
    <form className="space-y-3" {...formProps}>
      <input type="hidden" name="resumeId" value={result?.pendingId ?? resumeId ?? ''} />
      {children}
      <button className="btn btn-primary" disabled={pending} type="submit">
        {pending ? 'Wird verarbeitet …' : label}
      </button>
      {result && (
        <div role="status" className={result.ok ? 'text-emerald-700' : 'text-red-700'}>
          {result.error ?? result.message ?? 'Gespeichert.'}
          {result.link && (
            <p>
              <a className="underline break-all" href={result.link}>
                {result.link.startsWith('/payroll/employee')
                  ? 'Persönlicher Arbeitnehmerlink (vertraulich weitergeben)'
                  : 'Ergebnis öffnen'}
              </a>
              {result.link.startsWith('/payroll/employee') && (
                <button
                  className="btn-secondary mt-2 sm:ml-2 sm:mt-0"
                  type="button"
                  onClick={() =>
                    navigator.clipboard.writeText(
                      new URL(result.link!, window.location.origin).href,
                    )
                  }
                >
                  Link kopieren
                </button>
              )}
            </p>
          )}
        </div>
      )}
    </form>
  );
}
