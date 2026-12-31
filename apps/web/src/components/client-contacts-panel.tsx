'use client';

import { useState, useTransition } from 'react';
import { Mail, Phone, UserX, Pencil, Plus, X, CalendarOff, Send } from 'lucide-react';
import { FieldError, FormErrorSummary, fieldErrorProps } from '@/components/form-errors';
import { ActionForm, type FormAction, useActionForm } from '@/components/action-form';
import { ExistingContactConfirmation, LoginLinkNotice } from '@/components/contact-invite-feedback';
import { ConfirmModal } from '@/components/ui/modal';
import type { ActionResult } from '@/server/actions/types';
import type { ExistingContact } from '@/server/clients/contacts';
import { callAction } from '@/lib/call-action';
import type { LoginLinkDelivery } from '@/lib/login-link-delivery';

interface InviteResult extends ActionResult {
  loginLink?: LoginLinkDelivery;
  existingContact?: ExistingContact;
}

interface ContactFields {
  fullName: string;
  email: string;
  phone: string | null;
  role: string | null;
}

/** Server-Actions der Mandantenroute (clients/[id]/contacts/actions.ts), als Prop übergeben. */
export interface ContactActions {
  invite: FormAction<InviteResult>;
  deactivate: FormAction;
  update: (input: {
    contactId: string;
    clientId: string;
    fullName: string;
    email: string;
    phone: string | null;
    role: string | null;
    /** Angaben, aus denen die Zeile vorbelegt wurde. */
    loaded: ContactFields;
  }) => Promise<ActionResult>;
  rotateIcalToken: (input: { contactId: string; clientId: string }) => Promise<ActionResult>;
  sendLoginLink: (input: { contactId: string; clientId: string }) => Promise<InviteResult>;
}

interface Contact extends ContactFields {
  id: string;
  lastLoginAt: Date | null;
}

interface Props {
  clientId: string;
  contacts: Contact[];
  /** Warum der Mandant derzeit keinen Login-Link erhält; `null`, wenn er einen erhält. */
  loginLinkBlocked: string | null;
  actions: ContactActions;
}

export function ClientContactsPanel({ clientId, contacts, loginLinkBlocked, actions }: Props) {
  const [showForm, setShowForm] = useState(false);
  const [delivery, setDelivery] = useState<LoginLinkDelivery | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  return (
    <div className="card overflow-hidden mb-6">
      <div className="flex items-center justify-between px-5 py-3 border-b border-default">
        <div>
          <h2 className="text-sm font-medium text-primary">Ansprechpartner ({contacts.length})</h2>
          <p className="text-xs text-muted mt-0.5">
            Kontaktpersonen beim Mandanten. Per E-Mail bekommen sie Portal-Zugang und
            Benachrichtigungen.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setShowForm((v) => !v);
            setDelivery(null);
          }}
          className="btn-secondary text-xs py-1"
        >
          {showForm ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {showForm ? 'Schließen' : 'Anlegen'}
        </button>
      </div>

      {delivery && (
        <div className="px-5 py-3 border-b border-default">
          <LoginLinkNotice delivery={delivery} />
        </div>
      )}

      {showForm && (
        <div className="px-5 py-4 border-b border-default bg-gray-50/60">
          <InviteForm
            clientId={clientId}
            loginLinkBlocked={loginLinkBlocked}
            invite={actions.invite}
            onDone={(loginLink) => {
              setShowForm(false);
              setDelivery(loginLink);
            }}
          />
        </div>
      )}

      {contacts.length === 0 ? (
        <div className="px-6 py-8 text-center">
          <Mail className="h-8 w-8 text-disabled mx-auto mb-2" />
          <p className="text-sm text-disabled">Noch kein Ansprechpartner hinterlegt.</p>
        </div>
      ) : (
        <ul className="divide-y divide-border-subtle">
          {contacts.map((c) =>
            editingId === c.id ? (
              <EditRow
                key={c.id}
                contact={c}
                clientId={clientId}
                update={actions.update}
                onDone={() => setEditingId(null)}
              />
            ) : (
              <ContactRow
                key={c.id}
                contact={c}
                clientId={clientId}
                loginLinkBlocked={loginLinkBlocked}
                actions={actions}
                onEdit={() => setEditingId(c.id)}
              />
            ),
          )}
        </ul>
      )}
    </div>
  );
}

function InviteForm({
  clientId,
  loginLinkBlocked,
  invite,
  onDone,
}: {
  clientId: string;
  loginLinkBlocked: string | null;
  invite: ContactActions['invite'];
  /** Gespeichert; `null`, wenn kein Login-Link angefordert war. */
  onDone: (loginLink: LoginLinkDelivery | null) => void;
}) {
  const { state, pending, formProps } = useActionForm<InviteResult>(async (previous, data) => {
    const result = await invite(previous, data);
    if (result.ok) onDone(result.loginLink ?? null);
    return result;
  });
  const fieldErrors = state?.fieldErrors;

  return (
    <form {...formProps} className="space-y-3">
      <input type="hidden" name="clientId" value={clientId} />
      <FormErrorSummary
        error={state?.error}
        fieldErrors={fieldErrors}
        fieldIds={{
          fullName: 'contact-fullName',
          role: 'contact-role',
          email: 'contact-email',
          phone: 'contact-phone',
        }}
      />
      <ExistingContactConfirmation contact={state?.existingContact} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="contact-fullName">
            Name
          </label>
          <input
            id="contact-fullName"
            name="fullName"
            type="text"
            className="input"
            required
            minLength={2}
            maxLength={200}
            {...fieldErrorProps('fullName', fieldErrors)}
          />
          <FieldError name="fullName" errors={fieldErrors?.fullName} />
        </div>
        <div>
          <label className="label" htmlFor="contact-role">
            Rolle (optional)
          </label>
          <input
            id="contact-role"
            name="role"
            type="text"
            className="input"
            maxLength={80}
            placeholder="z. B. Geschäftsführer"
            {...fieldErrorProps('role', fieldErrors)}
          />
          <FieldError name="role" errors={fieldErrors?.role} />
        </div>
        <div>
          <label className="label" htmlFor="contact-email">
            E-Mail
          </label>
          <input
            id="contact-email"
            name="email"
            type="email"
            className="input"
            required
            maxLength={255}
            {...fieldErrorProps('email', fieldErrors)}
          />
          <FieldError name="email" errors={fieldErrors?.email} />
        </div>
        <div>
          <label className="label" htmlFor="contact-phone">
            Telefon (optional)
          </label>
          <input
            id="contact-phone"
            name="phone"
            type="tel"
            className="input"
            maxLength={50}
            {...fieldErrorProps('phone', fieldErrors)}
          />
          <FieldError name="phone" errors={fieldErrors?.phone} />
        </div>
      </div>
      <div>
        <label className="flex items-center gap-2 text-sm text-secondary">
          <input
            type="checkbox"
            name="sendInvite"
            value="1"
            defaultChecked={!loginLinkBlocked}
            disabled={Boolean(loginLinkBlocked)}
            aria-describedby={loginLinkBlocked ? 'contact-login-link-blocked' : undefined}
            className="disabled:opacity-40"
          />
          Login-Link per E-Mail senden
        </label>
        {loginLinkBlocked && (
          <p id="contact-login-link-blocked" className="text-xs text-muted mt-0.5">
            {loginLinkBlocked}
          </p>
        )}
      </div>
      <button type="submit" className="btn-primary text-sm" disabled={pending}>
        {pending ? 'Speichert…' : 'Anlegen'}
      </button>
    </form>
  );
}

function ContactRow({
  contact,
  clientId,
  loginLinkBlocked,
  actions,
  onEdit,
}: {
  contact: Contact;
  clientId: string;
  loginLinkBlocked: string | null;
  actions: Pick<ContactActions, 'deactivate' | 'rotateIcalToken' | 'sendLoginLink'>;
  onEdit: () => void;
}) {
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [confirmLoginLink, setConfirmLoginLink] = useState(false);
  const [delivery, setDelivery] = useState<LoginLinkDelivery | null>(null);
  return (
    <li className="px-5 py-3 flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1 grid grid-cols-3 gap-4 items-center">
        <div className="min-w-0">
          <p className="item-title">{contact.fullName}</p>
          {contact.role && <p className="text-xs text-muted truncate">{contact.role}</p>}
        </div>
        <div className="min-w-0 flex items-center gap-1.5 text-xs text-secondary">
          <Mail className="h-3.5 w-3.5 text-disabled shrink-0" />
          <a href={`mailto:${contact.email}`} className="truncate hover:underline">
            {contact.email}
          </a>
        </div>
        <div className="min-w-0 flex items-center gap-1.5 text-xs text-secondary">
          {contact.phone ? (
            <>
              <Phone className="h-3.5 w-3.5 text-disabled shrink-0" />
              <a href={`tel:${contact.phone}`} className="truncate hover:underline">
                {contact.phone}
              </a>
            </>
          ) : (
            <span className="text-disabled">—</span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={onEdit}
          className="text-disabled hover:text-primary p-1.5"
          title="Bearbeiten"
        >
          <Pencil className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            setDelivery(null);
            setConfirmLoginLink(true);
          }}
          disabled={Boolean(loginLinkBlocked)}
          className="text-disabled hover:text-primary p-1.5 disabled:opacity-40"
          title={loginLinkBlocked ? `Login-Link senden: ${loginLinkBlocked}` : 'Login-Link senden'}
        >
          <Send className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setConfirmRotate(true)}
          className="text-disabled hover:text-red-600 p-1.5"
          title="Kalender-Feed widerrufen"
        >
          <CalendarOff className="h-4 w-4" />
        </button>
        <ActionForm action={actions.deactivate} errorDisplay="inline">
          <input type="hidden" name="contactId" value={contact.id} />
          <input type="hidden" name="clientId" value={clientId} />
          <button
            type="submit"
            className="text-disabled hover:text-red-600 p-1.5"
            title="Deaktivieren"
          >
            <UserX className="h-4 w-4" />
          </button>
        </ActionForm>
      </div>
      {delivery && <LoginLinkNotice delivery={delivery} className="basis-full" />}
      {confirmLoginLink && (
        <ConfirmModal
          title="Login-Link senden"
          message={`${contact.fullName} erhält einen Login-Link für das Portal an ${contact.email}.`}
          confirmLabel="Senden"
          busyLabel="Sendet…"
          onConfirm={async () => {
            const result = await actions.sendLoginLink({ contactId: contact.id, clientId });
            if (result.ok) setDelivery(result.loginLink ?? null);
            return result;
          }}
          onClose={() => setConfirmLoginLink(false)}
        />
      )}
      {confirmRotate && (
        <ConfirmModal
          title="Kalender-Feed widerrufen"
          message={`Alle ausgegebenen iCal-Feed-URLs von ${contact.fullName} werden ungültig. Der Mandant muss den Kalender im Portal (Termine) neu abonnieren.`}
          confirmLabel="Widerrufen"
          busyLabel="Widerruft…"
          danger
          onConfirm={() => actions.rotateIcalToken({ contactId: contact.id, clientId })}
          onClose={() => setConfirmRotate(false)}
        />
      )}
    </li>
  );
}

function EditRow({
  contact,
  clientId,
  update,
  onDone,
}: {
  contact: Contact;
  clientId: string;
  update: ContactActions['update'];
  onDone: () => void;
}) {
  // Bleibt der Stand beim Öffnen, auch wenn die Seite die Liste neu lädt.
  const [loaded] = useState<ContactFields>(() => ({
    fullName: contact.fullName,
    email: contact.email,
    phone: contact.phone,
    role: contact.role,
  }));
  const [fullName, setFullName] = useState(loaded.fullName);
  const [email, setEmail] = useState(loaded.email);
  const [role, setRole] = useState(loaded.role ?? '');
  const [phone, setPhone] = useState(loaded.phone ?? '');
  const [result, setResult] = useState<ActionResult | null>(null);
  const [isPending, start] = useTransition();

  function save() {
    setResult(null);
    start(async () => {
      const r = await callAction(() =>
        update({
          contactId: contact.id,
          clientId,
          fullName: fullName.trim(),
          email: email.trim(),
          phone: phone.trim() || null,
          role: role.trim() || null,
          loaded,
        }),
      );
      if (!r.ok) {
        setResult(r);
        return;
      }
      onDone();
    });
  }

  return (
    <li className="px-5 py-3 bg-brand-50/30">
      <FormErrorSummary
        error={result?.error}
        fieldErrors={result?.fieldErrors}
        fieldIds={{
          fullName: `edit-contact-${contact.id}-fullName`,
          email: `edit-contact-${contact.id}-email`,
          role: `edit-contact-${contact.id}-role`,
          phone: `edit-contact-${contact.id}-phone`,
        }}
      />
      <div className="grid grid-cols-1 gap-3 mb-2 sm:grid-cols-2">
        <div>
          <label className="sr-only" htmlFor={`edit-contact-${contact.id}-fullName`}>
            Name
          </label>
          <input
            id={`edit-contact-${contact.id}-fullName`}
            type="text"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="input text-sm"
            placeholder="Name"
            maxLength={200}
            {...fieldErrorProps('fullName', result?.fieldErrors, { prefix: contact.id })}
          />
          <FieldError name="fullName" errors={result?.fieldErrors?.fullName} prefix={contact.id} />
        </div>
        <div>
          <label className="sr-only" htmlFor={`edit-contact-${contact.id}-email`}>
            E-Mail
          </label>
          <input
            id={`edit-contact-${contact.id}-email`}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="input text-sm"
            placeholder="E-Mail"
            maxLength={255}
            {...fieldErrorProps('email', result?.fieldErrors, { prefix: contact.id })}
          />
          <FieldError name="email" errors={result?.fieldErrors?.email} prefix={contact.id} />
        </div>
        <div>
          <label className="sr-only" htmlFor={`edit-contact-${contact.id}-role`}>
            Rolle
          </label>
          <input
            id={`edit-contact-${contact.id}-role`}
            type="text"
            value={role}
            onChange={(e) => setRole(e.target.value)}
            className="input text-sm"
            placeholder="Rolle"
            maxLength={80}
            {...fieldErrorProps('role', result?.fieldErrors, { prefix: contact.id })}
          />
          <FieldError name="role" errors={result?.fieldErrors?.role} prefix={contact.id} />
        </div>
        <div>
          <label className="sr-only" htmlFor={`edit-contact-${contact.id}-phone`}>
            Telefon
          </label>
          <input
            id={`edit-contact-${contact.id}-phone`}
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="input text-sm"
            placeholder="Telefon"
            maxLength={50}
            {...fieldErrorProps('phone', result?.fieldErrors, { prefix: contact.id })}
          />
          <FieldError name="phone" errors={result?.fieldErrors?.phone} prefix={contact.id} />
        </div>
      </div>
      <p className="text-xs text-muted mb-2">
        Die E-Mail ist die Portal-Login-Identität — eine Änderung wirkt sich auf künftige
        Magic-Link-Anmeldungen aus.
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={save}
          disabled={isPending}
          className="btn-primary text-xs py-1"
        >
          {isPending ? 'Speichert…' : 'Speichern'}
        </button>
        <button
          type="button"
          onClick={onDone}
          disabled={isPending}
          className="btn-secondary text-xs py-1"
        >
          Abbrechen
        </button>
      </div>
    </li>
  );
}
