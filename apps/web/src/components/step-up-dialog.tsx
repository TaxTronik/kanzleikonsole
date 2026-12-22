'use client';

// =============================================================================
// Bestätigungsdialog für kritische Aktionen (erneute Anmeldung, Step-up)
//
// Fachkatalog: FIBU-POST-STEPUP-001
//
// Der Dialog fragt beim Server nach dem Bestätigungsweg der laufenden Sitzung
// und zeigt genau diesen: Sicherheitsschlüssel berühren, TOTP-Code eingeben
// oder (nur Entwicklung) ohne Faktor bestätigen. Abbrechen, Escape und der
// Schließen-Button führen zu `onCancel`; Fehler bleiben im Dialog sichtbar, und
// ein neuer Versuch holt bei Bedarf eine frische Zeremonie.
//
// Für Aufrufer gibt es zwei Wege:
//   • withStepUp(action, run): führt die Server-Action aus und wiederholt sie
//     nach erfolgreicher Bestätigung einmal, wenn sie STEP_UP_REQUIRED meldet.
//   • <StepUpDialog action … onConfirmed onCancel />: deklarativ.
// =============================================================================

import {
  useEffect,
  useId,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { browserSupportsWebAuthn, startAuthentication } from '@simplewebauthn/browser';
import { Modal, showDialog } from '@/components/ui/modal';
import { isWebAuthnNotAllowedError } from '@/lib/webauthn-browser-error';
import { stepUpActionLabel, type StepUpAction } from '@/lib/step-up-catalog';
import type { ActionResult } from '@/server/actions/types';
import type { StepUpChallenge } from '@/server/auth/step-up';
import { beginStepUpAction, confirmStepUpAction } from '@/server/auth/step-up-actions';
import { callAction } from '@/lib/call-action';

export const STEP_UP_CANCELLED_MESSAGE = 'Die Bestätigung wurde abgebrochen.';
const BEGIN_FAILED_MESSAGE =
  'Die Bestätigung konnte nicht gestartet werden. Bitte erneut versuchen.';
const CONFIRM_FAILED_MESSAGE = 'Die Bestätigung ist fehlgeschlagen. Bitte erneut versuchen.';
const KEY_CANCELLED_MESSAGE =
  'Die Bestätigung mit dem Schlüssel wurde abgebrochen oder ist abgelaufen.';
const KEY_FAILED_MESSAGE = 'Die Bestätigung mit dem Sicherheitsschlüssel ist fehlgeschlagen.';
const NO_WEBAUTHN_MESSAGE =
  'Dieser Browser kann keine Sicherheitsschlüssel verwenden. Bitte nutzen Sie einen aktuellen Browser über HTTPS.';

function subscribeToWebAuthnSupport(): () => void {
  return () => undefined;
}

function getWebAuthnSupport(): boolean {
  return window.isSecureContext && browserSupportsWebAuthn();
}

function getServerWebAuthnSupport(): boolean {
  return true;
}

export interface StepUpDialogProps {
  action: StepUpAction;
  /** Bestätigung ausgestellt; die kritische Action kann jetzt (erneut) laufen. */
  onConfirmed: () => void;
  /** Abgebrochen (Button, Escape, Schließen). */
  onCancel: () => void;
}

interface DialogState {
  challenge: StepUpChallenge | null;
  loading: boolean;
  busy: boolean;
  error: string | null;
}

export function StepUpDialog({ action, onConfirmed, onCancel }: StepUpDialogProps) {
  const label = stepUpActionLabel(action);
  const codeId = useId();
  const errorId = useId();
  const webAuthnSupported = useSyncExternalStore(
    subscribeToWebAuthnSupport,
    getWebAuthnSupport,
    getServerWebAuthnSupport,
  );
  const [attempt, setAttempt] = useState(0);
  const [code, setCode] = useState('');
  const [state, setState] = useState<DialogState>({
    challenge: null,
    loading: true,
    busy: false,
    error: null,
  });

  // Weg und (beim Schlüssel) Zeremonie holen; nach einem Fehlschlag erneut.
  useEffect(() => {
    let active = true;
    beginStepUpAction({ action }).then(
      (result) => {
        if (!active) return;
        setState((current) =>
          result.ok
            ? { ...current, challenge: result.challenge, loading: false }
            : { ...current, challenge: null, loading: false, error: result.error },
        );
      },
      () => {
        if (active) {
          setState((current) => ({
            ...current,
            challenge: null,
            loading: false,
            error: BEGIN_FAILED_MESSAGE,
          }));
        }
      },
    );
    return () => {
      active = false;
    };
  }, [action, attempt]);

  /** Fehler zeigen und einen frischen Versuch vorbereiten (eine Zeremonie gilt nur einmal). */
  function failAndRestart(error: string) {
    setState({ challenge: null, loading: true, busy: false, error });
    setAttempt((value) => value + 1);
  }

  async function submit(proof: Parameters<typeof confirmStepUpAction>[0]['proof']) {
    const result = await callAction(() => confirmStepUpAction({ action, proof }));
    if (result.ok) {
      onConfirmed();
      return true;
    }
    if (proof.method === 'security_key') failAndRestart(result.error);
    else setState((current) => ({ ...current, busy: false, error: result.error }));
    return false;
  }

  async function confirmWithKey() {
    const challenge = state.challenge;
    if (state.busy || challenge?.method !== 'security_key' || !webAuthnSupported) return;
    setState((current) => ({ ...current, busy: true, error: null }));
    let response;
    try {
      response = await startAuthentication({ optionsJSON: challenge.options });
    } catch (caught) {
      failAndRestart(
        isWebAuthnNotAllowedError(caught) ? KEY_CANCELLED_MESSAGE : KEY_FAILED_MESSAGE,
      );
      return;
    }
    try {
      await submit({ method: 'security_key', ceremonyId: challenge.ceremonyId, response });
    } catch {
      failAndRestart(CONFIRM_FAILED_MESSAGE);
    }
  }

  async function confirmWithCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = code.trim();
    if (state.busy || !/^\d{6}$/.test(value)) return;
    setState((current) => ({ ...current, busy: true, error: null }));
    try {
      const confirmed = await submit({ method: 'totp', code: value });
      if (!confirmed) setCode('');
    } catch {
      setCode('');
      setState((current) => ({ ...current, busy: false, error: CONFIRM_FAILED_MESSAGE }));
    }
  }

  async function confirmInDevelopment() {
    if (state.busy) return;
    setState((current) => ({ ...current, busy: true, error: null }));
    try {
      await submit({ method: 'dev_skip_totp' });
    } catch {
      setState((current) => ({ ...current, busy: false, error: CONFIRM_FAILED_MESSAGE }));
    }
  }

  const { challenge, loading, busy, error } = state;

  return (
    <Modal title="Erneute Anmeldung" onClose={onCancel} maxWidth="max-w-sm" closeDisabled={busy}>
      <div data-step-up-action={action}>
        <h2 className="mb-2 flex items-center gap-2 text-base font-semibold text-primary">
          <ShieldCheck className="h-5 w-5 shrink-0" aria-hidden="true" />
          Aktion bestätigen
        </h2>
        <p className="mb-4 text-sm text-secondary">
          Für „{label}“ müssen Sie sich erneut ausweisen. Eine bestehende Sitzung genügt dafür
          nicht.
        </p>
        {error && (
          <div
            id={errorId}
            role="alert"
            className="mb-3 rounded bg-red-50 p-2 text-xs text-red-700"
          >
            {error}
          </div>
        )}
        <StepUpBody
          loading={loading}
          method={challenge?.method ?? null}
          busy={busy}
          onCancel={onCancel}
          code={code}
          codeId={codeId}
          errorId={error ? errorId : undefined}
          onCodeChange={(value) => setCode(value.replace(/\D/g, '').slice(0, 6))}
          onCodeSubmit={confirmWithCode}
          webAuthnSupported={webAuthnSupported}
          onKey={() => void confirmWithKey()}
          onDevelopment={() => void confirmInDevelopment()}
          onRetry={() => {
            setState((current) => ({ ...current, loading: true }));
            setAttempt((value) => value + 1);
          }}
        />
      </div>
    </Modal>
  );
}

interface StepUpBodyProps {
  loading: boolean;
  method: StepUpChallenge['method'] | null;
  busy: boolean;
  onCancel: () => void;
  code: string;
  codeId: string;
  /** Gesetzt, solange eine Fehlermeldung angezeigt wird. */
  errorId: string | undefined;
  onCodeChange: (value: string) => void;
  onCodeSubmit: (event: FormEvent<HTMLFormElement>) => void;
  webAuthnSupported: boolean;
  onKey: () => void;
  onDevelopment: () => void;
  onRetry: () => void;
}

function DialogActions({
  busy,
  onCancel,
  children,
}: {
  busy: boolean;
  onCancel: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex gap-2">
      <button type="button" onClick={onCancel} disabled={busy} className="btn-secondary flex-1">
        Abbrechen
      </button>
      {children}
    </div>
  );
}

/** Zeigt genau den Bestätigungsweg der Sitzung (oder Laden bzw. erneuten Versuch). */
function StepUpBody(props: StepUpBodyProps) {
  const { busy, onCancel } = props;
  if (props.loading) {
    return (
      <p className="mb-4 text-sm text-muted" role="status">
        Bestätigung wird vorbereitet…
      </p>
    );
  }
  if (props.method === 'totp') {
    return (
      <form onSubmit={props.onCodeSubmit} noValidate>
        <label htmlFor={props.codeId} className="mb-1 block text-sm font-medium text-primary">
          Code aus der Authenticator-App
        </label>
        <input
          id={props.codeId}
          name="code"
          autoFocus
          value={props.code}
          onChange={(event) => props.onCodeChange(event.target.value)}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          className="input mb-3 tracking-widest"
          disabled={busy}
          aria-invalid={props.errorId ? 'true' : undefined}
          aria-describedby={props.errorId}
        />
        <DialogActions busy={busy} onCancel={onCancel}>
          <button
            type="submit"
            disabled={busy || props.code.length !== 6}
            className="btn-primary flex-1"
          >
            {busy ? 'Wird geprüft…' : 'Bestätigen'}
          </button>
        </DialogActions>
      </form>
    );
  }
  if (props.method === 'security_key') {
    return (
      <>
        <p className="mb-4 text-sm text-secondary">
          {props.webAuthnSupported
            ? 'Stecken Sie Ihren Sicherheitsschlüssel ein und berühren Sie ihn nach der Aufforderung des Browsers.'
            : NO_WEBAUTHN_MESSAGE}
        </p>
        <DialogActions busy={busy} onCancel={onCancel}>
          <button
            type="button"
            autoFocus
            onClick={props.onKey}
            disabled={busy || !props.webAuthnSupported}
            className="btn-primary flex flex-1 items-center justify-center gap-2"
          >
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            {busy ? 'Warte auf Schlüssel…' : 'Schlüssel verwenden'}
          </button>
        </DialogActions>
      </>
    );
  }
  if (props.method === 'dev_skip_totp') {
    return (
      <>
        <p className="mb-4 text-sm text-secondary">
          Entwicklungsmodus: Die Bestätigung erfolgt ohne zweiten Faktor und wird im Audit so
          markiert.
        </p>
        <DialogActions busy={busy} onCancel={onCancel}>
          <button
            type="button"
            autoFocus
            onClick={props.onDevelopment}
            disabled={busy}
            className="btn-primary flex-1"
          >
            {busy ? 'Bitte warten…' : 'Bestätigen'}
          </button>
        </DialogActions>
      </>
    );
  }
  return (
    <DialogActions busy={busy} onCancel={onCancel}>
      <button type="button" onClick={props.onRetry} className="btn-primary flex-1">
        Erneut versuchen
      </button>
    </DialogActions>
  );
}

/** Öffnet den Dialog; `true` nach erfolgreicher Bestätigung, `false` bei Abbruch. */
export function requestStepUp(action: StepUpAction): Promise<boolean> {
  return showDialog(false, (settle) => (
    <StepUpDialog action={action} onConfirmed={() => settle(true)} onCancel={() => settle(false)} />
  ));
}

/** Ergebnis, wenn die Person die Bestätigung abbricht. */
export type StepUpCancelledResult = {
  ok: false;
  error: string;
  errorCode: 'STEP_UP_REQUIRED';
  cancelled: true;
};

/**
 * Führt eine kritische Server-Action aus. Meldet sie STEP_UP_REQUIRED, holt
 * der Dialog die Bestätigung ein, und die Action läuft genau einmal erneut.
 * Andere Ergebnisse (Erfolg, Fach- und Feldfehler) gehen unverändert zurück.
 */
export async function withStepUp<R extends ActionResult>(
  action: StepUpAction,
  run: () => Promise<R>,
  ask: (action: StepUpAction) => Promise<boolean> = requestStepUp,
): Promise<R | StepUpCancelledResult> {
  const first = await run();
  if (first.ok || first.errorCode !== 'STEP_UP_REQUIRED') return first;
  if (!(await ask(action))) {
    return {
      ok: false,
      error: STEP_UP_CANCELLED_MESSAGE,
      errorCode: 'STEP_UP_REQUIRED',
      cancelled: true,
    };
  }
  return run();
}
