'use client';

import { SettingsForm } from '@/components/settings-form-guard';

import { saveLegalAction } from './actions';
import type { LegalLinks } from '@/server/settings/legal';
import { useServerActionState } from '@/components/action-form';
import { FormRevision } from '@/components/form-revision';

export function LegalForm({ initial, revision }: { initial: LegalLinks; revision: string }) {
  const [state, formAction, isPending] = useServerActionState(saveLegalAction);

  return (
    <SettingsForm result={state} pending={isPending} action={formAction} className="space-y-4">
      <FormRevision revision={revision} result={state} />
      <div>
        <label className="label" htmlFor="legal-impressum">
          Impressum-URL
        </label>
        <input
          id="legal-impressum"
          name="impressumUrl"
          type="url"
          className="input"
          defaultValue={initial.impressumUrl}
          maxLength={500}
          placeholder="https://kanzlei-beispiel.de/impressum"
        />
      </div>

      <div>
        <label className="label" htmlFor="legal-privacy">
          Datenschutzerklärung-URL
        </label>
        <input
          id="legal-privacy"
          name="privacyUrl"
          type="url"
          className="input"
          defaultValue={initial.privacyUrl}
          maxLength={500}
          placeholder="https://kanzlei-beispiel.de/datenschutz"
        />
      </div>

      <p className="text-xs text-muted">
        Beide Links werden im Footer der Login-Seiten (Mitarbeiter + Mandantenportal) angezeigt —
        Pflicht nach Telemediengesetz und DSGVO. In angemeldeten Sitzungen werden die Links nicht
        prominent angezeigt.
      </p>

      <div className="flex items-center gap-3 pt-2">
        <button type="submit" className="btn-primary" disabled={isPending}>
          {isPending ? 'Speichere…' : 'Speichern'}
        </button>
        {state?.ok && <span className="text-sm text-emerald-700">Gespeichert.</span>}
        {state && !state.ok && <span className="text-sm text-red-700">{state.error}</span>}
      </div>
    </SettingsForm>
  );
}
