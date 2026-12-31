'use client';

// =============================================================================
// Formulare mit Server-Action: eine Hülle für alle Bereiche.
//
// `useActionForm` liefert Zustand und Formular-Props, `ActionForm` ist die
// fertige Komponente darauf (Felder als children, auch aus einer
// Server-Component). Beide lösen dieselben sechs Aufgaben:
//
//   - Eingaben bleiben nach einer Fehlermeldung stehen. React 19 setzt nach
//     `<form action={fn}>` jedes unkontrollierte Feld zurück, auch wenn die
//     Action einen Fehler meldet; kontrollierte Auswahl- und Kontrollkästchen
//     zeigen danach etwas anderes an als der Zustand. Der Submit-Handler startet
//     die Action deshalb selbst in einer Transition (useFormStatus bleibt aktiv).
//   - Nach Erfolg gilt `afterSuccess`: `reset` leert das Formular für die nächste
//     Erfassung, `keep` zeigt den gespeicherten Stand (Bearbeiten-Formulare).
//   - Verbindungsabbruch und Serverfehler erscheinen als Meldung im Formular
//     statt in error.tsx (lib/call-action.ts); redirect() und notFound() der
//     Action wirken weiter.
//   - Ein Doppelklick sendet nur einmal, auch während einer offenen Rückfrage.
//   - Das Absenden eines Formulars in einem Portal-Dialog steigt im React-Baum
//     auf und erreicht sonst das umgebende Formular; es wird hier ignoriert.
//   - Nach „Zurück“ oder Neuladen gilt der gespeicherte Stand. Ohne
//     `autoComplete="off"` setzt der Browser frühere Eingaben in die neu geladene
//     Seite ein: neben die neue Revision und am Zustand des Formulars vorbei. Eine
//     alte Angabe überschreibt dann eine neuere, eine Bestätigung gilt für einen
//     Stand, den niemand geprüft hat. Felder mit eigenem `autoComplete` (Anmeldung,
//     Kennwörter) füllt der Browser weiter aus.
//
// `action` bleibt am Formular, damit die Server-Action ohne JavaScript weiter
// per POST erreichbar ist. `useActionState` direkt zu verwenden verhindert
// __tests__/action-form-contract.test.ts.
//
// Mehrere Actions je Formular (Sammelaktionen): Submit-Buttons wählen per
// `data-action="<schlüssel>"` einen Eintrag aus `actions`; ohne Attribut gilt
// `action`. Ein Formular hat genau einen Ergebnis-Zustand.
// =============================================================================

import {
  startTransition,
  useActionState,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  type ComponentPropsWithoutRef,
  type FormEvent,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import { FieldErrorsProvider, FormErrorSummary } from '@/components/form-errors';
import {
  clearOneTimeInputs,
  followInitialValues,
  snapshotFields,
  type FieldSnapshot,
} from '@/components/form-saved-values';
import {
  SavedMessageLine,
  useSavedMessageScope,
  withSavedMessage,
} from '@/components/saved-message';
import { callAction } from '@/lib/call-action';
import type { ActionResult } from '@/server/actions/types';

export type FormAction<R extends ActionResult = ActionResult> = (
  previous: R | null,
  formData: FormData,
) => Promise<R>;

/**
 * `useActionState` für Server-Actions, deren Aufruf scheitern darf. Nur für
 * Formulare mit eigener Hülle (SettingsForm); sonst `useActionForm`.
 */
export function useServerActionState<R extends ActionResult>(action: FormAction<R>) {
  // Beim Rendern auf dem Server zählt nur die Action-Referenz selbst: Aus ihr
  // entsteht das POST-Ziel für Browser ohne JavaScript.
  const guarded: FormAction<R> =
    typeof window === 'undefined'
      ? action
      : (previous, formData) =>
          callAction(() => action(previous, formData)) as Promise<ActionResult> as Promise<R>;
  return useActionState<R | null, FormData>(guarded, null);
}

export interface ActionFormOptions<R extends ActionResult = ActionResult> {
  /** Weitere Actions, ausgewählt über `data-action` am Submit-Button. */
  actions?: Readonly<Record<string, FormAction<R>>>;
  /**
   * `reset` (Standard): Felder auf die Vorbelegung zurücksetzen. Zustände eigener
   * (kontrollierter) Felder setzt `onSuccess` oder die Action-Hülle zurück; in
   * children von `ActionForm` geht das nicht, dort gehören sie in ein eigenes
   * Formular mit `useActionForm`.
   * `keep`: gesendete Werte bleiben stehen; liefert der Server danach andere,
   * zeigen die Felder diese. Dateien und Kennwörter werden geleert. Nur für
   * Formulare, deren Felder gespeicherte Werte zeigen: Angaben, die der Server
   * nicht als Vorbelegung zurückgibt, sähen sonst gespeichert aus.
   */
  afterSuccess?: 'reset' | 'keep';
  /**
   * Nur bei `keep`: `true`, wenn nach diesem Ergebnis dieselben Dateien noch einmal
   * zu senden sind (Teilerfolg). Das Dateifeld behält dann seine Auswahl.
   */
  keepFiles?: (result: R) => boolean;
  /** Rückfrage oder Vorprüfung; `false` bricht ab. Gesendet wird der Stand des Klicks. */
  beforeSubmit?: (form: HTMLFormElement, submitter: Element | null) => boolean | Promise<boolean>;
  /** Unmittelbar vor dem Senden; die Felder sind schon gelesen (z. B. ein Codefeld leeren). */
  onSend?: (form: HTMLFormElement) => void;
  /** Nach jedem erfolgreichen Speichern (Dialog schließen, weiterleiten …). */
  onSuccess?: (result: R) => void;
}

/** FormData inkl. name/value des auslösenden Buttons — wie Reacts eigene Form-Actions. */
export function formDataWithSubmitter(form: HTMLFormElement, submitter: Element | null): FormData {
  if (
    !(submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement) ||
    !submitter.name
  ) {
    return new FormData(form);
  }
  const marker = submitter.ownerDocument.createElement('input');
  marker.type = 'hidden';
  marker.name = submitter.name;
  marker.value = submitter.value;
  // `form.id` wäre bei einem Feld namens `id` dieses Feld, nicht die Kennung.
  const formId = form.getAttribute('id');
  if (formId) marker.setAttribute('form', formId);
  submitter.parentNode?.insertBefore(marker, submitter);
  try {
    return new FormData(form);
  } finally {
    marker.remove();
  }
}

// Nur clientseitig: wird vor dem Aufruf der Server-Action wieder entfernt.
const ACTION_KEY_FIELD = '__actionFormKey';

export function useActionForm<R extends ActionResult = ActionResult>(
  action: FormAction<R>,
  {
    actions,
    afterSuccess = 'reset',
    keepFiles,
    beforeSubmit,
    onSend,
    onSuccess,
  }: ActionFormOptions<R> = {},
) {
  const inFlight = useRef(false);
  // Das zuletzt gesendete Formular; mehrere Formulare dürfen sich die Props teilen.
  const submitted = useRef<{ form: HTMLFormElement; fields: FieldSnapshot } | null>(null);
  const saved = useRef<{ form: HTMLFormElement; fields: FieldSnapshot } | null>(null);
  const succeeded = useRef(onSuccess);
  const filesStay = useRef(keepFiles);
  const [, renderAgain] = useReducer((renders: number) => renders + 1, 0);
  const [state, dispatch, pending] = useServerActionState<R>(
    actions
      ? (previous, formData) => {
          const key = formData.get(ACTION_KEY_FIELD);
          formData.delete(ACTION_KEY_FIELD);
          const selected = typeof key === 'string' ? actions[key] : undefined;
          return (selected ?? action)(previous, formData);
        }
      : action,
  );

  // Sobald das Formular wieder bedienbar erscheint, darf der nächste Klick absenden.
  useLayoutEffect(() => {
    if (!pending) inFlight.current = false;
  }, [pending, state]);

  useLayoutEffect(() => {
    filesStay.current = keepFiles;
  }, [keepFiles]);
  useLayoutEffect(() => {
    const sent = submitted.current;
    if (!state?.ok || !sent) return;
    if (afterSuccess === 'keep') {
      clearOneTimeInputs(sent.form, filesStay.current?.(state));
      saved.current = sent;
      return;
    }
    sent.form.reset();
    // Kontrollierte Auswahl- und Kontrollkästchen zeigen nach reset() etwas anderes
    // an als ihr Zustand; erst ein erneutes Rendern gleicht sie wieder an.
    renderAgain();
  }, [state, afterSuccess]);

  // Ohne Abhängigkeiten: Der neue Serverstand kommt mit der Antwort oder mit
  // irgendeinem späteren Rendern.
  useLayoutEffect(() => {
    if (!saved.current) return;
    const { form, fields } = saved.current;
    saved.current = { form, fields: followInitialValues(form, fields) };
  });

  useEffect(() => {
    succeeded.current = onSuccess;
  }, [onSuccess]);
  useEffect(() => {
    if (state?.ok) succeeded.current?.(state);
  }, [state]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    // Formular eines Portal-Dialogs innerhalb dieses Formulars: geht uns nichts an.
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    // Doppelklick: die laufende Übermittlung abwarten statt sie zu wiederholen.
    if (inFlight.current) return;
    const form = event.currentTarget;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    // Vor der Rückfrage lesen: Ein Refresh kann Felder und versteckte Stände ersetzen.
    const formData = formDataWithSubmitter(form, submitter);
    const key = submitter?.getAttribute('data-action');
    if (actions && key) formData.set(ACTION_KEY_FIELD, key);
    const fields = snapshotFields(form);
    const send = () => {
      submitted.current = { form, fields };
      onSend?.(form);
      startTransition(() => dispatch(formData));
    };

    const allowed = beforeSubmit?.(form, submitter) ?? true;
    if (allowed === false) return;
    inFlight.current = true;
    if (allowed === true) {
      send();
      return;
    }
    void allowed.then((confirmed) => {
      if (confirmed && form.isConnected) send();
      else inFlight.current = false;
    });
  }

  return {
    state,
    pending,
    /** Für `<form>`: action (ohne JavaScript), onSubmit, aria-busy, autoComplete. */
    formProps: {
      action: dispatch,
      onSubmit,
      'aria-busy': pending || undefined,
      autoComplete: 'off' as const,
    },
  };
}

export function ActionFormError({
  state,
  errorDisplay,
  fieldIds,
}: {
  state: ActionResult | null;
  errorDisplay: 'summary' | 'inline';
  fieldIds?: Record<string, string>;
}) {
  if (!state || state.ok) return null;
  if (errorDisplay === 'summary') {
    return (
      <FormErrorSummary error={state.error} fieldErrors={state.fieldErrors} fieldIds={fieldIds} />
    );
  }
  return (
    <p role="alert" className="mt-2 text-xs text-red-700 dark:text-red-400">
      {state.error ?? 'Aktion fehlgeschlagen.'}
    </p>
  );
}

function RefreshAfterSuccess({ state }: { state: ActionResult | null }) {
  const router = useRouter();
  useEffect(() => {
    if (state?.ok) router.refresh();
  }, [state, router]);
  return null;
}

function SuccessLine({
  saved,
  message,
  pendingText,
}: {
  saved: ReturnType<typeof useSavedMessageScope>;
  message: string | null;
  pendingText: string | null;
}) {
  const shown = saved?.[0] ?? message;
  return (
    <SavedMessageLine
      shown={saved !== null && shown !== null && pendingText === null}
      className="text-sm text-green-700 dark:text-green-400"
    >
      {pendingText ?? shown}
    </SavedMessageLine>
  );
}

type ActionFormProps<R extends ActionResult> = Omit<
  ComponentPropsWithoutRef<'form'>,
  'action' | 'onSubmit' | 'children' | 'autoComplete'
> &
  ActionFormOptions<R> & {
    children?: ReactNode;
    /**
     * `summary` (Standard): FormErrorSummary oberhalb der Felder.
     * `inline`: kurze Meldung unter dem Inhalt, für reine Button-Formulare.
     */
    errorDisplay?: 'summary' | 'inline';
    /** Feldname → Element-ID, damit die Zusammenfassung auf die Felder verlinkt. */
    fieldIds?: Record<string, string>;
    /** Absendeknopf mit Wartezustand unter den Feldern; ohne Angabe liefern ihn die children. */
    submitLabel?: ReactNode;
    /**
     * Statuszeile nach Erfolg (role="status"). Baut die Seite das Formular mit dem
     * gespeicherten Stand neu auf (Stand im `key`), gehört es in `SavedMessageScope`.
     */
    successMessage?: string;
    /** Serverdaten der Seite nach Erfolg neu laden, wenn die Action nicht revalidiert. */
    refreshOnSuccess?: boolean;
  } & (
    | { action: FormAction<R>; dataAction?: never }
    // Server-Actions, die nur die Formulardaten nehmen (ohne vorheriges Ergebnis).
    | { action?: never; dataAction: (formData: FormData) => Promise<R> }
  );

export function ActionForm<R extends ActionResult = ActionResult>({
  action,
  dataAction,
  actions,
  afterSuccess,
  keepFiles,
  beforeSubmit,
  onSend,
  onSuccess,
  children,
  errorDisplay = 'summary',
  fieldIds,
  submitLabel,
  successMessage,
  refreshOnSuccess,
  ...formAttributes
}: ActionFormProps<R>) {
  const scope = useSavedMessageScope();
  const saved = successMessage === undefined ? null : scope;
  const withMessage = (next: FormAction<R>) =>
    saved ? withSavedMessage(next, saved[1], () => successMessage ?? '') : next;
  const { state, pending, formProps } = useActionForm<R>(
    withMessage(action ?? ((_previous, formData) => dataAction(formData))),
    {
      actions:
        actions &&
        Object.fromEntries(Object.entries(actions).map(([key, next]) => [key, withMessage(next)])),
      afterSuccess,
      keepFiles,
      beforeSubmit,
      onSend: (form) => {
        saved?.[1](null);
        onSend?.(form);
      },
      onSuccess,
    },
  );
  const hasSubmit = submitLabel !== undefined;

  return (
    <form {...formAttributes} {...formProps}>
      {refreshOnSuccess ? <RefreshAfterSuccess state={state} /> : null}
      {errorDisplay === 'summary' ? (
        <ActionFormError state={state} errorDisplay="summary" fieldIds={fieldIds} />
      ) : null}
      <FieldErrorsProvider fieldErrors={state?.fieldErrors}>{children}</FieldErrorsProvider>
      {hasSubmit ? (
        <button type="submit" className="btn-primary" disabled={pending}>
          {pending ? 'Wird gespeichert…' : submitLabel}
        </button>
      ) : null}
      {successMessage !== undefined ? (
        <SuccessLine
          saved={saved}
          message={state?.ok ? successMessage : null}
          pendingText={pending ? (hasSubmit ? '' : 'Wird gespeichert…') : null}
        />
      ) : null}
      {errorDisplay === 'inline' ? <ActionFormError state={state} errorDisplay="inline" /> : null}
    </form>
  );
}
