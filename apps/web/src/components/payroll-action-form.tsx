'use client';

// Lohnformulare: gemeinsame Formularhülle (components/action-form.tsx) mit der
// Ausgabe von Ergebnislink und Arbeitnehmerlink. Scheitert ein Upload nach dem
// Anlegen des Journals, nennt die Action dessen Kennung (`pendingId`); der
// nächste Versuch führt diesen Vorgang fort, statt einen neuen anzulegen.

import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useActionForm } from '@/components/action-form';
import { FormRevision } from '@/components/form-revision';
import { ACTION_UNCONFIRMED, callAction } from '@/lib/call-action';

/** Zugangslink der beschäftigten Person, vom Server mit der Portal-Domain gebildet. */
const EMPLOYEE_LINK = '/payroll/employee#invite=';

export type PayrollActionResult = {
  ok: boolean;
  error?: string;
  message?: string;
  link?: string;
  pendingId?: string;
  /** Stand nach dem Speichern. */
  revision?: string;
};

export function PayrollActionForm({
  action,
  label,
  children,
  resumeId,
  edits,
  afterSuccess,
  onSuccess,
}: {
  action: (data: FormData) => Promise<PayrollActionResult>;
  label: string;
  children: ReactNode;
  resumeId?: string;
  /**
   * Stand des Vorgangs und die davon hier bearbeiteten Angaben. Jeder Beteiligte
   * zählt den Stand hoch; ein Konflikt ist nur die Änderung derselben Angaben.
   */
  edits?: { revision: number; saved: unknown };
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
    <form className="space-y-3" {...(edits ? { autoComplete: 'off' } : {})} {...formProps}>
      <input type="hidden" name="resumeId" value={result?.pendingId ?? resumeId ?? ''} />
      {edits && (
        <FormRevision
          name="revision"
          revision={String(edits.revision)}
          savedInput={JSON.stringify(edits.saved)}
          result={result}
        />
      )}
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
                {result.link.includes(EMPLOYEE_LINK)
                  ? 'Persönlicher Arbeitnehmerlink (vertraulich weitergeben)'
                  : 'Ergebnis öffnen'}
              </a>
              {result.link.includes(EMPLOYEE_LINK) && (
                <button
                  className="btn-secondary mt-2 sm:ml-2 sm:mt-0"
                  type="button"
                  onClick={() => navigator.clipboard.writeText(result.link!)}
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
