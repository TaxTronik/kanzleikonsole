'use client';

// Rückmeldungen beim Anlegen eines Ansprechpartners, gemeinsam für Mandantenakte
// und Onboarding-Assistent (server/clients/contacts.ts, lib/login-link-delivery.ts).

import { LOGIN_LINK_MESSAGES, type LoginLinkDelivery } from '@/lib/login-link-delivery';
import type { ExistingContact } from '@/server/clients/contacts';

/**
 * Rückfrage, wenn die E-Mail schon zu einem Ansprechpartner des Mandanten
 * gehört. Die Bestätigung gilt nur für diesen: Trifft eine geänderte E-Mail
 * einen anderen, fragt die Action erneut.
 */
export function ExistingContactConfirmation({ contact }: { contact?: ExistingContact }) {
  if (!contact) return null;
  return (
    <label key={contact.id} className="flex items-start gap-2 text-sm text-primary">
      <input
        type="checkbox"
        name="confirmedContactId"
        value={contact.id}
        className="mt-0.5 h-4 w-4 rounded border-strong text-brand-600"
      />
      <span>
        {contact.active
          ? 'Vorhandenen Ansprechpartner aktualisieren'
          : 'Ansprechpartner wieder aktivieren und aktualisieren'}
        <span className="block text-xs text-muted">
          Leere Felder lassen die gespeicherten Angaben unverändert.
        </span>
      </span>
    </label>
  );
}

/** Ausgang des angeforderten Login-Links. */
export function LoginLinkNotice({
  delivery,
  className = '',
}: {
  delivery: LoginLinkDelivery;
  className?: string;
}) {
  const sent = delivery === 'sent';
  return (
    <p
      role={sent ? 'status' : 'alert'}
      className={`${sent ? 'alert-success-sm' : 'alert-warning'} ${className}`}
    >
      {LOGIN_LINK_MESSAGES[delivery]}
    </p>
  );
}
