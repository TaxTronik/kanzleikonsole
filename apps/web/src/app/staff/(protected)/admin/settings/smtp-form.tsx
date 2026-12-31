'use client';

import { SettingsForm } from '@/components/settings-form-guard';

import { useState, useTransition, type SubmitEvent } from 'react';
import { Send, RefreshCw, CheckCircle2, AlertCircle } from 'lucide-react';
import { saveSmtpAction, sendTestMailAction, resetSmtpAction, type ActionResult } from './actions';
import type { SmtpFormConfig } from '@/server/settings/smtp';
import { confirmDialog } from '@/components/ui/modal';
import { useServerActionState } from '@/components/action-form';
import { FormRevision } from '@/components/form-revision';
import { callAction } from '@/lib/call-action';

interface Props {
  /** Ohne Passwort; der Browser erhält nur dessen Zustand. */
  initial: SmtpFormConfig | null;
  /** `formRevision` der gespeicherten Angaben. */
  revision: string;
  envFallback: {
    host: string;
    port: number;
    from: string;
  };
  defaultTestTo: string;
}

const COMMON_PRESETS: Array<{ label: string; host: string; port: number; secure: boolean }> = [
  { label: 'Gmail (SMTP-Relay)', host: 'smtp.gmail.com', port: 587, secure: false },
  { label: 'Microsoft 365 / Exchange', host: 'smtp.office365.com', port: 587, secure: false },
  { label: 'mailbox.org', host: 'smtp.mailbox.org', port: 465, secure: true },
  { label: 'IONOS (1&1)', host: 'smtp.ionos.de', port: 587, secure: false },
  { label: 'Strato', host: 'smtp.strato.de', port: 465, secure: true },
  { label: 'Telekom', host: 'securesmtp.t-online.de', port: 465, secure: true },
];

/**
 * Das gespeicherte Passwort gehört nur zum gespeicherten Zugang; ein anderer
 * Server darf es nie erhalten (die Server Action prüft dasselbe).
 */
function isStoredAccount(initial: SmtpFormConfig | null, host: string, user: string): boolean {
  if (!initial) return false;
  return (
    host.trim().toLowerCase() === initial.host.trim().toLowerCase() &&
    user.trim() === initial.user.trim()
  );
}

/** Konfiguration mit hinterlegtem Passwort (auch nicht lesbarem), sonst `null`. */
function withStoredPassword(initial: SmtpFormConfig | null): SmtpFormConfig | null {
  return !initial || initial.passwordState === 'NONE' ? null : initial;
}

function UnreadablePasswordNotice({ stored }: { stored: SmtpFormConfig | null }) {
  if (stored?.passwordState !== 'UNREADABLE') return null;
  return (
    <div role="alert" className="alert-warning leading-relaxed">
      Das gespeicherte SMTP-Passwort ist nicht lesbar, etwa nach einem Schlüsselwechsel. Bis es neu
      eingegeben oder der frühere Schlüssel wiederhergestellt ist, versendet TaxTronik keine Mails
      über diese Konfiguration. Beim Speichern anderer Felder bleibt es unverändert erhalten.
    </div>
  );
}

interface PasswordFieldProps {
  password: string;
  user: string;
  /** Hinterlegtes Passwort samt Zugang; `null` ohne gespeichertes Passwort. */
  stored: SmtpFormConfig | null;
  sameAccount: boolean;
  keepPassword: boolean;
  onPassword: (value: string) => void;
  onKeep: (keep: boolean) => void;
}

function SmtpPasswordField({
  password,
  user,
  stored,
  sameAccount,
  keepPassword,
  onPassword,
  onKeep,
}: PasswordFieldProps) {
  return (
    <div>
      <label className="label" htmlFor="password">
        Passwort
      </label>
      <input
        id="password"
        name="password"
        type="password"
        className="input"
        value={password}
        onChange={(e) => onPassword(e.target.value)}
        placeholder={keepPassword ? '⬢⬢⬢⬢⬢⬢⬢⬢' : ''}
        autoComplete="new-password"
        required={stored !== null && !sameAccount && user.trim() !== ''}
      />
      {stored && (
        <label className="mt-1 inline-flex items-center gap-1.5 text-xs text-muted">
          <input
            type="checkbox"
            className="switch"
            name="keepPassword"
            checked={keepPassword}
            disabled={!sameAccount}
            onChange={(e) => onKeep(e.target.checked)}
          />
          Gespeichertes Passwort beibehalten
        </label>
      )}
      {stored && !sameAccount && (
        <p className="mt-1 text-xs text-muted">
          Das gespeicherte Passwort gilt nur für {stored.host}
          {stored.user ? ` mit Benutzername ${stored.user}` : ''}. Bitte das Passwort des neuen
          Zugangs eingeben.
        </p>
      )}
    </div>
  );
}

export function SmtpForm({ initial, revision, envFallback, defaultTestTo }: Props) {
  const [host, setHost] = useState(initial?.host ?? '');
  const [port, setPort] = useState<number>(initial?.port ?? 587);
  const [secure, setSecure] = useState<boolean>(initial?.secure ?? false);
  const [user, setUser] = useState(initial?.user ?? '');
  const [from, setFrom] = useState(initial?.from ?? '');
  const [replyTo, setReplyTo] = useState(initial?.replyTo ?? '');
  const [password, setPassword] = useState('');
  const storedPassword = withStoredPassword(initial);
  const [keepRequested, setKeepPassword] = useState(storedPassword !== null);
  const sameAccount = isStoredAccount(initial, host, user);
  const keepPassword = keepRequested && sameAccount;
  const [testTo, setTestTo] = useState(defaultTestTo);
  const [testResult, setTestResult] = useState<ActionResult | null>(null);
  const [isTesting, startTest] = useTransition();
  const [isResetting, startReset] = useTransition();
  const [resetError, setResetError] = useState<string | null>(null);

  const [saveState, saveAction, isSaving] = useServerActionState(saveSmtpAction);

  function applyPreset(p: (typeof COMMON_PRESETS)[number]) {
    setHost(p.host);
    setPort(p.port);
    setSecure(p.secure);
  }

  async function onTest(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setTestResult(null);
    startTest(async () => {
      const fd = new FormData(form);
      // Werte aus den Hauptfeldern in das Test-Formular überführen
      fd.set('host', host);
      fd.set('port', String(port));
      if (secure) fd.set('secure', 'on');
      fd.set('user', user);
      fd.set('password', password);
      if (keepPassword) fd.set('keepPassword', 'on');
      fd.set('from', from);
      fd.set('replyTo', replyTo);
      fd.set('testTo', testTo);
      const r = await callAction(() => sendTestMailAction(null, fd));
      setTestResult(r);
    });
  }

  async function onReset() {
    if (
      !(await confirmDialog(
        'Konfiguration zurücksetzen? Mails laufen danach wieder über die ENV-Vorgabe.',
        { title: 'SMTP-Konfiguration zurücksetzen', confirmLabel: 'Zurücksetzen', danger: true },
      ))
    )
      return;
    setResetError(null);
    startReset(async () => {
      const r = await callAction(() => resetSmtpAction());
      if (r.ok) window.location.reload();
      else setResetError(r.error ?? 'Zurücksetzen fehlgeschlagen.');
    });
  }

  return (
    <div className="space-y-6">
      {!initial && (
        <div className="rounded-md border border-blue-200 dark:border-blue-900/60 bg-blue-50 dark:bg-blue-900/20 px-4 py-3 text-xs text-blue-900 dark:text-blue-200">
          Aktuell aktiv: <strong>ENV-Vorgabe</strong> ({envFallback.host}:{envFallback.port},
          Absender {envFallback.from}). Sobald Sie hier speichern, wird stattdessen die
          Kanzlei-Konfiguration verwendet.
        </div>
      )}

      <UnreadablePasswordNotice stored={storedPassword} />

      <SettingsForm result={saveState} pending={isSaving} action={saveAction} className="space-y-4">
        <FormRevision revision={revision} result={saveState} ownState />
        {/* Anbieter-Presets */}
        <div>
          <div className="text-xs text-muted mb-1.5">Anbieter-Schnellwahl</div>
          <div className="flex flex-wrap gap-2">
            {COMMON_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => applyPreset(p)}
                className="text-xs px-2 py-1 rounded border border-default hover:bg-gray-100 text-secondary"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2">
            <label className="label" htmlFor="host">
              SMTP-Server
            </label>
            <input
              id="host"
              name="host"
              type="text"
              className="input"
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="smtp.kanzlei.example.de"
              required
            />
          </div>
          <div>
            <label className="label" htmlFor="port">
              Port
            </label>
            <input
              id="port"
              name="port"
              type="number"
              className="input"
              value={port}
              onChange={(e) => setPort(Number(e.target.value))}
              min={1}
              max={65535}
              required
            />
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="switch"
            name="secure"
            checked={secure}
            onChange={(e) => setSecure(e.target.checked)}
          />
          <span>
            SSL/TLS ab der Verbindung (Port 465). Sonst ist STARTTLS Pflicht, außer auf Port 25.
          </span>
        </label>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="user">
              Benutzername
            </label>
            <input
              id="user"
              name="user"
              type="text"
              className="input"
              value={user}
              onChange={(e) => setUser(e.target.value)}
              placeholder="(optional, oft Absender-Adresse)"
              autoComplete="off"
            />
          </div>
          <SmtpPasswordField
            password={password}
            user={user}
            stored={storedPassword}
            sameAccount={sameAccount}
            keepPassword={keepPassword}
            onPassword={(value) => {
              setPassword(value);
              if (value) setKeepPassword(false);
            }}
            onKeep={(keep) => {
              setKeepPassword(keep);
              if (keep) setPassword('');
            }}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="from">
              Absender (From-Header)
            </label>
            <input
              id="from"
              name="from"
              type="text"
              className="input"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              placeholder="Kanzlei Mustermann <kanzlei@example.de>"
              required
            />
          </div>
          <div>
            <label className="label" htmlFor="replyTo">
              Antwort-an (optional)
            </label>
            <input
              id="replyTo"
              name="replyTo"
              type="text"
              className="input"
              value={replyTo}
              onChange={(e) => setReplyTo(e.target.value)}
              placeholder="info@example.de"
            />
          </div>
        </div>

        <div className="flex items-center justify-between pt-2">
          <button type="submit" className="btn-primary" disabled={isSaving}>
            {isSaving ? 'Speichere…' : 'Speichern'}
          </button>
          {saveState?.ok && (
            <span className="trend-up">
              <CheckCircle2 className="h-4 w-4" />
              Gespeichert.
            </span>
          )}
          {saveState && !saveState.ok && (
            <span className="trend-down">
              <AlertCircle className="h-4 w-4" />
              {saveState.error}
            </span>
          )}
        </div>
      </SettingsForm>

      {/* Test-Versand */}
      <form
        onSubmit={onTest}
        data-settings-no-track
        className="rounded-md border border-default bg-surface-raised p-4 space-y-2"
      >
        <div className="text-sm font-medium text-primary">Test-Mail senden</div>
        <p className="text-xs text-muted">
          Schickt eine Test-Mail mit den aktuellen Eingaben (ohne zu speichern). So prüfen Sie
          Server und Anmeldedaten, bevor Sie übernehmen.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex-1 min-w-[14rem]">
            <label className="label" htmlFor="testTo">
              Empfänger
            </label>
            <input
              id="testTo"
              name="testTo"
              type="email"
              className="input"
              value={testTo}
              onChange={(e) => setTestTo(e.target.value)}
              required
            />
          </div>
          <button
            type="submit"
            className="btn-secondary inline-flex items-center gap-1.5"
            disabled={isTesting || !host || !from}
          >
            <Send className="h-3.5 w-3.5" />
            {isTesting ? 'Sende…' : 'Test senden'}
          </button>
        </div>
        {testResult?.ok && (
          <div className="trend-up">
            <CheckCircle2 className="h-4 w-4" />
            Test-Mail verschickt — bitte Posteingang prüfen.
          </div>
        )}
        {testResult && !testResult.ok && (
          <div className="trend-down">
            <AlertCircle className="h-4 w-4" />
            {testResult.error}
          </div>
        )}
      </form>

      {initial && (
        <div className="border-t border-default pt-4">
          <button
            type="button"
            onClick={onReset}
            disabled={isResetting}
            className="text-xs text-muted hover:text-red-700 dark:hover:text-red-400 inline-flex items-center gap-1.5"
          >
            <RefreshCw className="h-3 w-3" />
            Kanzlei-Konfiguration zurücksetzen (wieder ENV-Fallback verwenden)
          </button>
          {resetError && (
            <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-400">
              {resetError}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
