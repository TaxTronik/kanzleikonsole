'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { KeyRound, RotateCcw, Tags } from 'lucide-react';
import { startAuthentication } from '@simplewebauthn/browser';
import { isWebAuthnNotAllowedError } from '@/lib/webauthn-browser-error';
import {
  beginHardwareRecoveryStepUpAction,
  recoverHardwareAccessAction,
  resetPasswordAction,
  resetTotpAction,
  setActiveAction,
  setRolesAction,
  setPermissionsAction,
  setProfessionalProfileAction,
} from './actions';
import { setStaffSkillsAction } from '../skills/actions';
import { STAFF_PERMISSIONS, type StaffPermissionName } from '@/lib/staff-permissions';
import { STAFF_PASSWORD_MAX_LENGTH, STAFF_PASSWORD_MIN_LENGTH } from '@/lib/staff-password-policy';
import { confirmDialog, Modal } from '@/components/ui/modal';
import { callAction } from '@/lib/call-action';

export function ToggleActiveForm({
  userId,
  active,
  openWork,
  taxCms,
}: {
  userId: string;
  active: boolean;
  /** Noch zugewiesene Vorgänge als Aufzählung; leer, wenn nichts offen ist. */
  openWork: string;
  /** Tax-CMS in Betrieb: Dessen Zuständigkeiten fehlen in `openWork`. */
  taxCms: boolean;
}) {
  const [isPending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        disabled={isPending}
        onClick={async () => {
          setError(null);
          if (
            active &&
            !(await confirmDialog(
              [
                'Benutzer wirklich deaktivieren?',
                openWork &&
                  `Noch zugewiesen: ${openWork}. Das bleibt bei der Person, bis Sie es umverteilen. Die Links dazu stehen danach über der Liste.`,
                taxCms &&
                  'Zuständigkeiten im Tax-CMS sind hier nicht enthalten; bitte dort je Mandant prüfen.',
              ]
                .filter(Boolean)
                .join(' '),
              {
                title: 'Benutzer deaktivieren',
                confirmLabel: 'Deaktivieren',
                danger: true,
              },
            ))
          )
            return;
          start(async () => {
            const result = await callAction(() => setActiveAction({ userId, active: !active }));
            if (!result.ok) setError(result.error ?? 'Änderung fehlgeschlagen.');
          });
        }}
        className={
          active
            ? 'text-xs text-red-700 hover:underline'
            : 'text-xs text-emerald-700 hover:underline'
        }
      >
        {active ? 'Deaktivieren' : 'Aktivieren'}
      </button>
      {error && (
        <span role="alert" className="text-xs text-red-700 dark:text-red-400">
          {error}
        </span>
      )}
    </span>
  );
}

const ROLE_OPTIONS = ['EMPLOYEE', 'PARTNER', 'ADMIN'] as const;

export function ProfessionalProfileForm({
  userId,
  isProfessional,
  advisorNumber,
  source,
  revision,
  disabled,
}: {
  userId: string;
  isProfessional: boolean;
  advisorNumber: string | null;
  source: string | null;
  /** Stand der geladenen Angaben (server/actions/form-revision.ts). */
  revision: string;
  disabled?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [qualified, setQualified] = useState(isProfessional);
  const [number, setNumber] = useState(advisorNumber ?? '');
  const [loaded, setLoaded] = useState(revision);
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [gaps, setGaps] = useState<Array<{ id: string; name: string }>>([]);
  return (
    <div className="mt-3 space-y-3 border-t border-default pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-primary">Berufliches Profil</p>
        {!editing && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setQualified(isProfessional);
              setNumber(advisorNumber ?? '');
              setLoaded(revision);
              setMessage(null);
              setGaps([]);
              setEditing(true);
            }}
            className="btn-secondary px-2 py-1 text-xs"
          >
            Bearbeiten
          </button>
        )}
      </div>
      {source === 'legacy' && (
        <p className="text-xs text-amber-700">
          Aus bestehender Mandatszuordnung übernommen; bitte fachlich bestätigen.
        </p>
      )}
      {editing ? (
        <form
          className="space-y-3 rounded-lg border border-default bg-surface-page p-3"
          aria-label="Berufliches Profil bearbeiten"
          onSubmit={async (event) => {
            event.preventDefault();
            if (disabled || pending) return;
            setMessage(null);
            if (
              isProfessional &&
              !qualified &&
              !(await confirmDialog(
                'Qualifikation entziehen? Bestehende Zuordnungen und frühere Freigaben bleiben erhalten; neue GwG-Freigaben werden gesperrt.',
                {
                  title: 'Berufsträgerqualifikation entziehen',
                  confirmLabel: 'Entziehen',
                  danger: true,
                },
              ))
            )
              return;
            start(async () => {
              try {
                const result = await setProfessionalProfileAction({
                  userId,
                  isProfessional: qualified,
                  datevAdvisorNumber: number,
                  expectedRevision: loaded,
                });
                setMessage(
                  result.ok ? 'Gespeichert.' : (result.error ?? 'Speichern fehlgeschlagen.'),
                );
                setGaps(result.assignmentGaps ?? []);
                if (result.ok) setEditing(false);
              } catch {
                setMessage('Speichern fehlgeschlagen. Bitte erneut versuchen.');
              }
            });
          }}
        >
          <label className="flex items-center gap-2 text-xs text-primary">
            <input
              type="checkbox"
              checked={qualified}
              disabled={disabled || pending}
              onChange={(event) => setQualified(event.target.checked)}
            />
            Berufsträger
          </label>
          <div>
            <label className="mb-1 block text-xs text-muted" htmlFor={`advisor-${userId}`}>
              DATEV-Beraternummer (intern)
            </label>
            <input
              id={`advisor-${userId}`}
              type="text"
              value={number}
              onChange={(event) => setNumber(event.target.value)}
              maxLength={40}
              className="input w-full text-xs"
              disabled={disabled || pending}
              autoFocus
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={disabled || pending}
              className="btn-primary px-2 py-1 text-xs"
            >
              {pending
                ? 'Speichert…'
                : source === 'legacy'
                  ? 'Speichern / Qualifikation bestätigen'
                  : 'Speichern'}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setEditing(false);
                setMessage(null);
              }}
              className="btn-secondary px-2 py-1 text-xs"
            >
              Abbrechen
            </button>
          </div>
        </form>
      ) : (
        <dl className="space-y-2 text-xs">
          <div>
            <dt className="text-muted">Berufsträger</dt>
            <dd className="font-medium text-primary">{isProfessional ? 'Ja' : 'Nein'}</dd>
          </div>
          <div>
            <dt className="text-muted">DATEV-Beraternummer (intern)</dt>
            <dd className="break-all font-medium text-primary">
              {advisorNumber || 'Nicht hinterlegt'}
            </dd>
          </div>
        </dl>
      )}
      {message && (
        <p role="status" className="text-xs text-secondary">
          {message}
        </p>
      )}
      {gaps.length > 0 && (
        <div role="alert" className="text-xs text-amber-700">
          <p>{gaps.length} Mandat(e) ohne aktiven qualifizierten Berufsträger:</p>
          <ul>
            {gaps.map((client) => (
              <li key={client.id}>
                <Link className="underline" href={`/staff/clients/${client.id}/edit`}>
                  {client.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
type Role = (typeof ROLE_OPTIONS)[number];

/**
 * Auswahl mit dem Serverstand, aus dem sie stammt. Ein neuer Serverstand gilt nur
 * ohne offene Änderungen; sonst weist die Action das Speichern ab, statt entzogene
 * Rollen oder Rechte wiederherzustellen.
 */
function useLoadedSelection(current: string[], revision: string) {
  const adopt = () => ({
    values: new Set(current),
    loaded: revision,
    seen: revision,
    dirty: false,
  });
  const [state, setState] = useState(adopt);
  if (state.seen !== revision) {
    setState(state.dirty ? { ...state, seen: revision } : adopt());
  }
  return {
    ...state,
    toggle: (value: string) =>
      setState((s) => {
        const values = new Set(s.values);
        if (!values.delete(value)) values.add(value);
        return { ...s, values, dirty: true };
      }),
    saved: (next: string | undefined) =>
      setState((s) => ({ ...s, loaded: next ?? s.loaded, dirty: false })),
  };
}

export function SetRolesForm({
  userId,
  currentRoles,
  revision,
  disabled,
  canAssignAdmin,
  disabledReason,
}: {
  userId: string;
  currentRoles: string[];
  /** Stand der geladenen Rollen (server/actions/form-revision.ts). */
  revision: string;
  disabled?: boolean;
  canAssignAdmin: boolean;
  disabledReason?: string;
}) {
  const selection = useLoadedSelection(currentRoles, revision);
  const { values: roles, dirty } = selection;
  const [isPending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function toggle(role: Role) {
    selection.toggle(role);
    setError(null);
  }

  function save() {
    start(async () => {
      const result = await callAction(() =>
        setRolesAction({
          userId,
          roles: Array.from(roles) as Role[],
          expectedRevision: selection.loaded,
        }),
      );
      // Nur bei Erfolg als gespeichert zeigen: Eine abgelehnte Entziehung darf
      // nicht wie erledigt aussehen, Rolle und Sitzung bestehen dann weiter.
      if (result.ok) {
        selection.saved(result.revision);
        setError(null);
      } else {
        setError(result.error ?? 'Speichern fehlgeschlagen.');
      }
    });
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <div className="flex min-w-0 flex-wrap gap-1">
        {ROLE_OPTIONS.map((r) => {
          const has = roles.has(r);
          const optionDisabled = disabled || (r === 'ADMIN' && !canAssignAdmin);
          const title = disabled
            ? (disabledReason ?? 'Eigene Rollen können nicht geändert werden')
            : r === 'ADMIN' && !canAssignAdmin
              ? 'Die ADMIN-Rolle kann nur durch einen ADMIN vergeben werden'
              : '';
          return (
            <button
              key={r}
              type="button"
              disabled={optionDisabled}
              onClick={() => toggle(r)}
              className={
                has
                  ? 'min-h-6 px-2 py-0.5 rounded text-[10px] font-medium bg-brand-600 text-on-brand'
                  : 'min-h-6 px-2 py-0.5 rounded text-[10px] font-medium bg-gray-100 text-secondary hover:bg-gray-200'
              }
              title={title}
            >
              {r}
            </button>
          );
        })}
      </div>
      {dirty && !disabled && (
        <button
          type="button"
          onClick={save}
          disabled={isPending}
          className="text-xs text-brand-700 hover:underline"
        >
          {isPending ? '…' : 'Speichern'}
        </button>
      )}
      {error && (
        <span role="alert" className="text-xs text-red-700 dark:text-red-400">
          {error}
        </span>
      )}
    </div>
  );
}

// iter87: Einzelrechte (Kurz-Chips; ADMIN/PARTNER haben implizit alles —
// dann sind die Chips ausgeblendet, siehe page.tsx). Liste + Texte aus der
// zentralen Quelle (lib/staff-permissions), nicht mehr hier kopiert.
type Permission = StaffPermissionName;

export function SetPermissionsForm({
  userId,
  currentPermissions,
  revision,
}: {
  userId: string;
  currentPermissions: string[];
  /** Stand der geladenen Einzelrechte (server/actions/form-revision.ts). */
  revision: string;
}) {
  const selection = useLoadedSelection(currentPermissions, revision);
  const { values: perms, dirty } = selection;
  const [isPending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function toggle(p: Permission) {
    selection.toggle(p);
    setError(null);
  }

  function save() {
    start(async () => {
      const res = await callAction(() =>
        setPermissionsAction({
          userId,
          permissions: Array.from(perms) as Permission[],
          expectedRevision: selection.loaded,
        }),
      );
      // Nur bei Erfolg als gespeichert markieren — sonst bleibt „Speichern"
      // sichtbar und der Fehler wird angezeigt (vorher: stiller Falsch-Erfolg).
      if (res.ok) {
        selection.saved(res.revision);
        setError(null);
      } else {
        setError(res.error ?? 'Speichern fehlgeschlagen.');
      }
    });
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <div className="flex min-w-0 flex-wrap gap-1">
        {STAFF_PERMISSIONS.map((p) => {
          const has = perms.has(p.key);
          return (
            <button
              key={p.key}
              type="button"
              onClick={() => toggle(p.key)}
              className={
                has
                  ? 'min-h-6 px-2 py-0.5 rounded text-[10px] font-medium bg-emerald-700 text-white'
                  : 'min-h-6 px-2 py-0.5 rounded text-[10px] font-medium bg-gray-100 text-secondary hover:bg-gray-200'
              }
              title={p.label}
            >
              {p.short}
            </button>
          );
        })}
      </div>
      {dirty && (
        <button
          type="button"
          onClick={save}
          disabled={isPending}
          className="text-xs text-brand-700 hover:underline"
        >
          {isPending ? '…' : 'Speichern'}
        </button>
      )}
      {error && (
        <span role="alert" className="text-xs text-red-700 dark:text-red-400">
          {error}
        </span>
      )}
    </div>
  );
}

function HardwareAccessRecoveryForm({
  userId,
  hardwareKeyCount,
  actorHardwareOnly,
}: {
  userId: string;
  hardwareKeyCount: number;
  actorHardwareOnly: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [actorPassword, setActorPassword] = useState('');
  const [actorTotpCode, setActorTotpCode] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startRecovery] = useTransition();
  const recoveryFormId = `hardware-recovery-${userId}`;

  async function submitRecovery(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !(await confirmDialog(
        'Alle registrierten Sicherheitsschlüssel werden gelöscht, der reine Hardware-Zugang wird deaktiviert und alle Sitzungen werden beendet. Die Person meldet sich mit dem neuen Passwort an und richtet 2FA erneut ein.',
        {
          title: 'Hardware-Zugang wiederherstellen',
          confirmLabel: 'Zugang zurücksetzen',
          danger: true,
        },
      ))
    ) {
      return;
    }

    setMessage(null);
    startRecovery(async () => {
      try {
        let hardwareProof: {
          ceremonyId?: string;
          response?: Awaited<ReturnType<typeof startAuthentication>>;
        } = {};
        if (actorHardwareOnly) {
          const begin = await beginHardwareRecoveryStepUpAction({ targetUserId: userId });
          if ('error' in begin) {
            setMessage({ ok: false, text: begin.error });
            return;
          }
          hardwareProof = {
            ceremonyId: begin.ceremonyId,
            response: await startAuthentication({ optionsJSON: begin.options }),
          };
        }

        const result = await recoverHardwareAccessAction({
          targetUserId: userId,
          newPassword: password,
          confirmPassword: confirmation,
          actorPassword: actorHardwareOnly ? undefined : actorPassword,
          actorTotpCode: actorHardwareOnly ? undefined : actorTotpCode,
          ...hardwareProof,
        });
        if (!result.ok) {
          setMessage({
            ok: false,
            text: result.error ?? 'Der Hardware-Zugang konnte nicht wiederhergestellt werden.',
          });
          return;
        }
        setPassword('');
        setConfirmation('');
        setActorPassword('');
        setActorTotpCode('');
        setOpen(false);
        setMessage({
          ok: true,
          text: 'Hardware-Zugang zurückgesetzt; alle Sitzungen wurden abgemeldet.',
        });
      } catch (caught) {
        setMessage({
          ok: false,
          text: isWebAuthnNotAllowedError(caught)
            ? 'Die Bestätigung mit dem Sicherheitsschlüssel wurde abgebrochen oder ist abgelaufen.'
            : 'Die zusätzliche Identitätsbestätigung ist fehlgeschlagen. Bitte erneut versuchen.',
        });
      }
    });
  }

  return (
    <div className="min-w-0 space-y-2">
      <p className="text-xs text-secondary">
        Nur Sicherheitsschlüssel ({hardwareKeyCount} registriert)
      </p>
      <button
        type="button"
        onClick={() => {
          setOpen((current) => !current);
          setMessage(null);
        }}
        className="inline-flex items-center gap-1 text-xs text-red-700 hover:underline"
        aria-expanded={open}
        aria-controls={recoveryFormId}
      >
        <RotateCcw className="h-3.5 w-3.5" aria-hidden />
        Hardware-Zugang wiederherstellen
      </button>

      {open && (
        <form
          id={recoveryFormId}
          onSubmit={submitRecovery}
          className="space-y-2 rounded-md border border-red-200 bg-red-50 p-3"
        >
          <p className="text-[11px] text-red-800">
            Löscht alle Sicherheitsschlüssel und beendet alle Sitzungen. Beim nächsten Login muss
            2FA neu eingerichtet werden.
          </p>
          {actorHardwareOnly ? (
            <p className="text-[11px] font-medium text-red-900">
              Bestätigen Sie den Vorgang anschließend mit Ihrem eigenen Sicherheitsschlüssel.
            </p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block text-[11px] text-muted">
                Ihr aktuelles Passwort
                <input
                  type="password"
                  value={actorPassword}
                  onChange={(event) => setActorPassword(event.target.value)}
                  autoComplete="current-password"
                  className="input mt-1"
                  required
                  maxLength={4096}
                />
              </label>
              <label className="block text-[11px] text-muted">
                Ihr aktueller 2FA-Code
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  value={actorTotpCode}
                  onChange={(event) => setActorTotpCode(event.target.value.replace(/\D/g, ''))}
                  autoComplete="one-time-code"
                  className="input mt-1"
                  required
                  minLength={6}
                  maxLength={6}
                />
              </label>
            </div>
          )}
          <label className="block text-[11px] text-muted">
            Neues Initial-Passwort
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="new-password"
              className="input mt-1"
              required
              minLength={STAFF_PASSWORD_MIN_LENGTH}
              maxLength={STAFF_PASSWORD_MAX_LENGTH}
            />
          </label>
          <label className="block text-[11px] text-muted">
            Initial-Passwort wiederholen
            <input
              type="password"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              autoComplete="new-password"
              className="input mt-1"
              required
              minLength={STAFF_PASSWORD_MIN_LENGTH}
              maxLength={STAFF_PASSWORD_MAX_LENGTH}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={pending} className="btn-primary px-2 py-1 text-xs">
              {pending ? 'Setzt zurück…' : 'Zugang zurücksetzen'}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              disabled={pending}
              className="text-xs text-muted hover:underline"
            >
              Abbrechen
            </button>
          </div>
        </form>
      )}

      {message && (
        <p
          role={message.ok ? 'status' : 'alert'}
          className={message.ok ? 'text-xs text-emerald-700' : 'text-xs text-red-700'}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}

export function AccountSecurityForm({
  userId,
  isSelf,
  isAdminAccount,
  blockedReason,
  hardwareOnly,
  hardwareKeyCount,
  actorHardwareOnly,
  totpEnrolled,
  totpConfigured,
}: {
  userId: string;
  isSelf: boolean;
  isAdminAccount: boolean;
  blockedReason?: string;
  hardwareOnly: boolean;
  hardwareKeyCount: number;
  actorHardwareOnly: boolean;
  totpEnrolled: boolean;
  totpConfigured: boolean;
}) {
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [passwordPending, startPassword] = useTransition();
  const [totpPending, startTotp] = useTransition();

  function submitPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    startPassword(async () => {
      const result = await callAction(() =>
        resetPasswordAction({
          userId,
          password,
          confirmPassword: confirmation,
        }),
      );
      if (result.ok) {
        setPassword('');
        setConfirmation('');
        setPasswordOpen(false);
        setMessage({ ok: true, text: 'Passwort gesetzt; alle Sitzungen wurden abgemeldet.' });
      } else {
        setMessage({ ok: false, text: result.error ?? 'Passwort konnte nicht gesetzt werden.' });
      }
    });
  }

  async function resetTotp() {
    if (
      !(await confirmDialog('2FA wirklich zurücksetzen? Der Benutzer muss sie neu einrichten.', {
        title: '2FA zurücksetzen',
        confirmLabel: 'Zurücksetzen',
        danger: true,
      }))
    )
      return;
    setMessage(null);
    startTotp(async () => {
      const result = await callAction(() => resetTotpAction({ userId }));
      setMessage(
        result.ok
          ? { ok: true, text: '2FA zurückgesetzt; alle Sitzungen wurden abgemeldet.' }
          : { ok: false, text: result.error ?? '2FA konnte nicht zurückgesetzt werden.' },
      );
    });
  }

  if (isSelf) {
    return (
      <div className="space-y-1 text-xs">
        <Link
          href="/staff/profile"
          className="inline-flex items-center gap-1 text-brand-700 hover:underline"
        >
          <KeyRound className="h-3.5 w-3.5" />
          Eigenen Zugang verwalten
        </Link>
        <p className="text-disabled">
          {hardwareOnly
            ? `Nur Sicherheitsschlüssel (${hardwareKeyCount}). Recovery ${
                isAdminAccount
                  ? 'ausschließlich per Administrations-CLI.'
                  : 'durch eine übergeordnete Rolle.'
              }`
            : isAdminAccount
              ? 'Eigene 2FA: Reset ausschließlich per Administrations-CLI.'
              : 'Eigene 2FA: Reset durch eine übergeordnete Rolle.'}
        </p>
      </div>
    );
  }

  if (blockedReason) {
    return <p className="text-xs text-disabled">{blockedReason}</p>;
  }

  if (hardwareOnly) {
    return (
      <HardwareAccessRecoveryForm
        userId={userId}
        hardwareKeyCount={hardwareKeyCount}
        actorHardwareOnly={actorHardwareOnly}
      />
    );
  }

  return (
    <div className="min-w-0 space-y-2">
      <div className="flex min-w-0 flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            setPasswordOpen((open) => !open);
            setMessage(null);
          }}
          className="inline-flex items-center gap-1 text-xs text-brand-700 hover:underline"
        >
          <KeyRound className="h-3.5 w-3.5" />
          Passwort setzen
        </button>
        <button
          type="button"
          onClick={resetTotp}
          disabled={!totpConfigured || totpPending}
          className="inline-flex items-center gap-1 text-xs text-secondary hover:text-primary hover:underline disabled:cursor-not-allowed disabled:text-disabled disabled:no-underline"
          title={
            totpConfigured ? '2FA-Zuordnung und Backup-Codes löschen' : 'Keine 2FA eingerichtet'
          }
        >
          <RotateCcw className="h-3.5 w-3.5" />
          {totpPending ? 'Setzt zurück…' : '2FA zurücksetzen'}
        </button>
      </div>

      {passwordOpen && (
        <form
          onSubmit={submitPassword}
          className="space-y-2 rounded-md border border-default bg-gray-50 p-3"
        >
          <label className="block text-[11px] text-muted">
            Neues Passwort
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="new-password"
              className="input mt-1"
              required
              minLength={STAFF_PASSWORD_MIN_LENGTH}
              maxLength={STAFF_PASSWORD_MAX_LENGTH}
            />
          </label>
          <label className="block text-[11px] text-muted">
            Passwort wiederholen
            <input
              type="password"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              autoComplete="new-password"
              className="input mt-1"
              required
              minLength={STAFF_PASSWORD_MIN_LENGTH}
              maxLength={STAFF_PASSWORD_MAX_LENGTH}
            />
          </label>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={passwordPending}
              className="btn-primary px-2 py-1 text-xs"
            >
              {passwordPending ? 'Speichert…' : 'Speichern'}
            </button>
            <button
              type="button"
              onClick={() => setPasswordOpen(false)}
              className="text-xs text-muted hover:underline"
            >
              Abbrechen
            </button>
          </div>
        </form>
      )}

      {message && (
        <p className={message.ok ? 'text-xs text-emerald-700' : 'text-xs text-red-700'}>
          {message.text}
        </p>
      )}
      {!totpEnrolled && totpConfigured && (
        <p className="text-[11px] text-amber-700">2FA-Einrichtung ist noch offen.</p>
      )}
    </div>
  );
}

interface SkillOption {
  id: string;
  label: string;
  color: string | null;
}

export function SetSkillsForm({
  userId,
  currentSkillIds,
  revision,
  allSkills,
}: {
  userId: string;
  currentSkillIds: string[];
  /** Stand der geladenen Zuordnung (server/actions/form-revision.ts). */
  revision: string;
  allSkills: SkillOption[];
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set(currentSkillIds));
  const [loaded, setLoaded] = useState(revision);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function save() {
    startTransition(async () => {
      const result = await callAction(() =>
        setStaffSkillsAction({
          staffId: userId,
          skillIds: Array.from(selected),
          expectedRevision: loaded,
        }),
      );
      if (result.ok) setOpen(false);
      else setError(result.error ?? 'Speichern fehlgeschlagen.');
    });
  }

  return (
    <div className="inline-block">
      <button
        type="button"
        onClick={() => {
          setSelected(new Set(currentSkillIds));
          setLoaded(revision);
          setError(null);
          setOpen(true);
        }}
        className="text-xs text-muted hover:text-primary p-1"
        title="Tätigkeiten zuordnen"
        aria-label="Tätigkeiten zuordnen"
      >
        <Tags className="h-4 w-4" />
      </button>
      {open && (
        <Modal
          title="Tätigkeiten zuordnen"
          onClose={() => setOpen(false)}
          closeDisabled={isPending}
          maxWidth="max-w-lg"
        >
          <h2 className="mb-1 pr-8 text-lg font-semibold text-primary">Tätigkeiten zuordnen</h2>
          <p className="mb-4 text-sm text-muted">
            Wählen Sie die Tätigkeitsbereiche dieser Person aus.
          </p>
          <div className="max-h-[55vh] space-y-1 overflow-y-auto rounded-md border border-default p-2">
            {allSkills.length === 0 ? (
              <p className="px-2 py-3 text-sm text-muted">Noch keine Bereiche definiert.</p>
            ) : (
              allSkills.map((s) => (
                <label
                  key={s.id}
                  className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 text-sm hover:bg-surface-raised"
                >
                  <input
                    type="checkbox"
                    checked={selected.has(s.id)}
                    onChange={() => toggle(s.id)}
                    className="rounded border-strong text-brand-600"
                  />
                  <span className="text-primary">{s.label}</span>
                </label>
              ))
            )}
          </div>
          {error && (
            <p role="alert" className="alert-error-sm mt-3">
              {error}
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2 border-t border-default pt-4">
            <button
              type="button"
              onClick={() => setOpen(false)}
              disabled={isPending}
              className="btn-secondary"
            >
              Abbrechen
            </button>
            <button type="button" onClick={save} disabled={isPending} className="btn-primary">
              {isPending ? 'Speichert …' : 'Speichern'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
