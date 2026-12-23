'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Copy, Check, X } from 'lucide-react';
import { sendInviteAction, cancelInviteAction } from './invite-actions';
import { fmtDateTimeShort } from '@/lib/fmt';
import { GWG_INVITE_STATUS_LABELS } from '@/lib/domain-labels';
import type { MailDeliverySummary } from '@/lib/mail-delivery-status';
import { MailDeliveryStatus } from '@/components/mail-delivery-status';
import { FieldError, fieldErrorProps, type FieldErrors } from '@/components/form-errors';
import { confirmDialog } from '@/components/ui/modal';
import { callAction } from '@/lib/call-action';
import type { ActionResult } from '@/server/actions/types';

interface Contact {
  fullName: string;
  email: string;
}

interface Invite {
  id: string;
  inviteName: string;
  inviteEmail: string;
  status: string;
  createdAt: string;
  expiresAt: string;
  submittedAt: string | null;
  /** F-08: Zustellstatus der Einladungsmail aus der Mail-Outbox. */
  mailDelivery?: MailDeliverySummary[];
}

function CreatedInviteLink({ link, formId }: { link: string; formId: string }) {
  const [copied, setCopied] = useState(false);
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  }
  return (
    <div className="rounded-md bg-green-50 p-3 space-y-2" role="status" aria-live="polite">
      <p className="text-sm text-green-800">
        Einladung erstellt. Mandant erhält gleich eine Mail mit dem Link. Sie können den Link aber
        auch manuell weiterleiten:
      </p>
      <div className="flex items-center gap-2">
        <label className="sr-only" htmlFor={`${formId}-link`}>
          Einladungslink
        </label>
        <input
          id={`${formId}-link`}
          readOnly
          value={link}
          className="input text-xs font-mono bg-surface"
          onFocus={(e) => e.currentTarget.select()}
        />
        <button type="button" onClick={copyLink} className="btn-secondary text-xs">
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          {copied ? 'kopiert' : 'kopieren'}
        </button>
      </div>
    </div>
  );
}

/** Name oder E-Mail der eingeladenen Person mit der Meldung des Servers am Feld. */
function InviteeField({
  formId,
  name,
  label,
  type,
  maxLength,
  value,
  onChange,
  fieldErrors,
}: {
  formId: string;
  name: 'inviteName' | 'inviteEmail';
  label: string;
  type: 'text' | 'email';
  maxLength: number;
  value: string;
  onChange: (value: string) => void;
  fieldErrors: FieldErrors | undefined;
}) {
  const id = `${formId}-${name}`;
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="input"
        maxLength={maxLength}
        {...fieldErrorProps(name, fieldErrors, { prefix: formId })}
      />
      <FieldError name={name} errors={fieldErrors?.[name]} prefix={formId} />
    </div>
  );
}

/** Eben versendete Einladung; `listed`, sobald die Seite sie in ihrer Liste gezeigt hat. */
interface CreatedInvite {
  inviteId?: string;
  link: string;
  listed: boolean;
}

function isOpenInvite({ status }: Invite): boolean {
  return status === 'PENDING' || status === 'STARTED';
}

/**
 * Link der eben versendeten Einladung. Auch andere und das eigene Einreichen ziehen
 * Einladungen zurück; ihr Link gilt dann nicht mehr.
 */
function useCreatedInvite(invites: Invite[]) {
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const listed = invites.find((invite) => invite.id === created?.inviteId);
  if (created && listed && !created.listed) setCreated({ ...created, listed: true });
  const valid = listed ? isOpenInvite(listed) : created?.listed === false;
  return { validLink: created && valid ? created.link : null, setCreated };
}

function CancelError({ message }: { message: string | null }) {
  return message ? (
    <div className="alert-error-sm mt-3" role="alert">
      {message}
    </div>
  ) : null;
}

export function InviteSection({
  clientId,
  clientName,
  gwgCheckId,
  disabledReason,
  contacts,
  latestInviteId,
  invites,
}: {
  clientId: string;
  clientName: string;
  gwgCheckId?: string;
  disabledReason?: string;
  contacts: Contact[];
  /** Zuletzt ausgestellte Einladung, auch wenn die Liste sie nicht mehr zeigt. */
  latestInviteId: string | null;
  invites: Invite[];
}) {
  const router = useRouter();
  const formId = `gwg-invite-${gwgCheckId ?? clientId}`;
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(contacts[0]?.fullName ?? '');
  const [email, setEmail] = useState(contacts[0]?.email ?? '');
  const [isPending, start] = useTransition();
  const [rejection, setRejection] = useState<ActionResult | null>(null);
  const { validLink, setCreated } = useCreatedInvite(invites);
  const [cancelError, setCancelError] = useState<string | null>(null);

  function pickContact(c: Contact) {
    setName(c.fullName);
    setEmail(c.email);
  }

  /** Nur die letzte Abweisung gilt, ob beim Senden oder beim Zurückziehen. */
  function clearRejections() {
    setRejection(null);
    setCancelError(null);
  }

  function send() {
    clearRejections();
    setCreated(null);
    start(async () => {
      const r = await callAction(() =>
        sendInviteAction({
          clientId,
          inviteName: name.trim(),
          inviteEmail: email.trim(),
          gwgCheckId,
          expectedLatestInviteId: latestInviteId,
        }),
      );
      if (!r.ok) {
        setRejection(r);
        if (r.errorCode === 'CONFLICT') router.refresh();
        return;
      }
      setCreated(r.link ? { inviteId: r.inviteId, link: r.link, listed: false } : null);
    });
  }

  async function cancel(id: string) {
    if (
      !(await confirmDialog('Einladung zurückziehen? Der Link wird sofort ungültig.', {
        title: 'Einladung zurückziehen',
        confirmLabel: 'Zurückziehen',
        danger: true,
      }))
    )
      return;
    clearRejections();
    start(async () => {
      const r = await callAction(() => cancelInviteAction({ id }));
      // Nur der zurückgezogene Link gilt nicht mehr; eine Ablehnung darf nicht wie erledigt
      // aussehen.
      if (r.ok) setCreated((shown) => (shown?.inviteId === id ? null : shown));
      else setCancelError(r.error ?? 'Die Einladung wurde nicht zurückgezogen.');
      if (r.errorCode === 'CONFLICT') router.refresh();
    });
  }

  const activeInvites = invites.filter(isOpenInvite);
  const otherInvites = invites.filter((i) => !isOpenInvite(i));

  return (
    <div>
      <div className="flex items-center justify-end">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="btn-secondary text-xs"
          disabled={Boolean(disabledReason)}
          title={disabledReason}
          aria-expanded={open}
          aria-controls={`${formId}-form`}
        >
          {open ? 'Schließen' : '+ Einladung senden'}
        </button>
      </div>

      {disabledReason && <div className="py-2 text-xs text-muted">{disabledReason}</div>}

      {open && (
        <div
          id={`${formId}-form`}
          className="mt-3 rounded-md border border-default bg-surface-raised p-4 space-y-3"
        >
          {contacts.length > 0 && (
            <div>
              <p className="text-xs text-muted mb-2">Bekannte Ansprechpartner:</p>
              <div className="flex flex-wrap gap-2">
                {contacts.map((c) => (
                  <button
                    key={c.email}
                    type="button"
                    onClick={() => pickContact(c)}
                    className="text-xs px-2 py-1 rounded bg-surface border border-default hover:bg-gray-100"
                  >
                    {c.fullName} <span className="text-disabled">· {c.email}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <InviteeField
              formId={formId}
              name="inviteName"
              label="Name"
              type="text"
              maxLength={200}
              value={name}
              onChange={setName}
              fieldErrors={rejection?.fieldErrors}
            />
            <InviteeField
              formId={formId}
              name="inviteEmail"
              label="E-Mail"
              type="email"
              maxLength={255}
              value={email}
              onChange={setEmail}
              fieldErrors={rejection?.fieldErrors}
            />
          </div>
          <p className="text-xs text-muted">
            Mandant: <strong>{clientName}</strong> · Einladung gilt 14 Tage.
          </p>
          {rejection && (
            <div className="alert-error-sm" role="alert">
              {rejection.error ?? 'Fehler.'}
            </div>
          )}
          {validLink && <CreatedInviteLink link={validLink} formId={formId} />}
          <div className="flex justify-end">
            <button type="button" onClick={send} disabled={isPending} className="btn-primary">
              {isPending ? 'Sendet…' : 'Einladung versenden'}
            </button>
          </div>
        </div>
      )}

      <CancelError message={cancelError} />

      {invites.length === 0 ? null : (
        <div className="divide-y divide-border-subtle">
          {activeInvites.map((i) => (
            <div key={i.id} className="px-6 py-3 flex items-center justify-between text-sm">
              <div>
                <p className="font-medium text-primary">{i.inviteName}</p>
                <p className="text-xs text-muted">
                  {i.inviteEmail} · gültig bis {fmtDateTimeShort(new Date(i.expiresAt))}
                </p>
                {i.mailDelivery?.map((summary) => (
                  <p key={summary.purpose} className="text-xs">
                    <MailDeliveryStatus summary={summary} />
                  </p>
                ))}
              </div>
              <div className="flex items-center gap-3">
                <span className={i.status === 'STARTED' ? 'badge-yellow' : 'badge-gray'}>
                  {GWG_INVITE_STATUS_LABELS[i.status]}
                </span>
                <button
                  type="button"
                  onClick={() => cancel(i.id)}
                  className="text-xs text-red-700 hover:underline inline-flex items-center gap-1"
                  disabled={isPending}
                >
                  <X className="h-3 w-3" /> Zurückziehen
                </button>
              </div>
            </div>
          ))}
          {otherInvites.length > 0 && (
            <details className="px-6 py-3 text-xs text-muted">
              <summary className="cursor-pointer">{otherInvites.length} ältere Einladungen</summary>
              <ul className="mt-2 space-y-1">
                {otherInvites.map((i) => (
                  <li key={i.id} className="flex items-center justify-between">
                    <span>
                      {i.inviteName} · {i.inviteEmail}
                    </span>
                    <span>
                      {GWG_INVITE_STATUS_LABELS[i.status]}
                      {i.submittedAt && ` · ${fmtDateTimeShort(new Date(i.submittedAt))}`}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
