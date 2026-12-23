'use client';

// =============================================================================
// Übernahme einer Strukturversion in die offene GwG-Prüfung (Fachkatalog:
// GWG-BENEFICIAL-OWNERS-001, GWG-REPRESENTATIVE-AUTHORITY-001).
//
// Hat jemand anderes Prüfung, Übernahme oder Mandantenart inzwischen geändert, weist
// der Server ab, und die Seite lädt den aktuellen Stand nach. Meldung und Vermerk
// bleiben dabei stehen; die Bestätigung gilt nur für den Stand, zu dem sie gesetzt
// wurde. Lässt der neue Stand keine Übernahme mehr zu, steht die Meldung über dem Grund.
// =============================================================================

import { useRouter } from 'next/navigation';
import { ActionFormError, useActionForm, type FormAction } from '@/components/action-form';
import { SavedMessageLine } from '@/components/saved-message';
import { callAction } from '@/lib/call-action';
import type { ActionResult } from '@/server/actions/types';
import type { GwgClientKind } from '@/server/gwg/shown-client-kind';

/** Gezeigter Stand, für den die Übernahme gilt. */
export interface GwgStructureTarget {
  checkId: string;
  /** Kalendertag der Anlage in Kanzleizeit. */
  checkCreatedOn: string;
  shownClientKind: GwgClientKind;
  versionId: string;
  versionRevision: number;
  contentHash: string;
  bindingRevision: number;
}

type BindResult = ActionResult & { checkId?: string };

export function GwgStructureForm({
  action,
  clientId,
  target,
  hint,
}: {
  action: FormAction;
  clientId: string;
  /** `null`: Zurzeit lässt sich nichts übernehmen; `hint` nennt den Grund. */
  target: GwgStructureTarget | null;
  hint: string | null;
}) {
  const router = useRouter();
  const bind: FormAction<BindResult> = async (previous, formData) => {
    const result = await callAction(() => action(previous, formData));
    if (result.ok || result.errorCode === 'CONFLICT') router.refresh();
    return { ...result, checkId: String(formData.get('checkId')) };
  };
  // Auf dem Server zählt die Action-Referenz selbst (POST ohne JavaScript).
  const { state, pending, formProps } = useActionForm<BindResult>(
    typeof window === 'undefined' ? action : bind,
  );
  const rejection = pending ? null : state;
  const saved = !pending && state?.ok === true && state.checkId === target?.checkId;

  if (!target) {
    return (
      <>
        <ActionFormError state={rejection} errorDisplay="summary" />
        <p className="text-sm">{hint}</p>
      </>
    );
  }
  const shownState = `${target.checkId}:${target.bindingRevision}:${target.versionId}:${target.shownClientKind}`;
  return (
    <form {...formProps} className="border rounded p-4 space-y-3">
      <ActionFormError state={rejection} errorDisplay="summary" />
      <input type="hidden" name="clientId" value={clientId} />
      <input type="hidden" name="checkId" value={target.checkId} />
      <input type="hidden" name="shownClientKind" value={target.shownClientKind} />
      <input type="hidden" name="versionId" value={target.versionId} />
      <input type="hidden" name="expectedBindingRevision" value={target.bindingRevision} />
      <p>
        Strukturversion {target.versionRevision} ausdrücklich in die offene Prüfung vom{' '}
        {target.checkCreatedOn} übernehmen.
      </p>
      <p className="text-xs break-all">Struktur SHA-256: {target.contentHash}</p>
      <label className="label">
        Herkunft, Bedeutung und noch offene fachliche Prüfung
        <textarea className="input" name="note" minLength={10} maxLength={3000} required />
      </label>
      <label className="flex gap-2 text-sm">
        <input key={shownState} type="checkbox" name="confirmed" required />
        Ich bestätige diese konkrete Strukturversion als Arbeitsgrundlage. Eine laufende Einreichung
        wird auf Entwurf zurückgesetzt und muss erneut vorgelegt werden.
      </label>
      <button className="btn-secondary">Version für diese GwG-Prüfung binden</button>
      <SavedMessageLine shown={saved} className="text-sm text-green-700 dark:text-green-400">
        {pending ? 'Wird gespeichert…' : saved ? 'Gespeichert.' : null}
      </SavedMessageLine>
    </form>
  );
}
