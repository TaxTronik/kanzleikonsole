// =============================================================================
// Ansprechpartner anlegen: gemeinsamer Schreibweg von Mandantenakte und
// Onboarding-Assistent (Fachkatalog: ACCESS-TENANT-RLS-001).
//
// Gibt es die E-Mail beim Mandanten schon, trifft „Anlegen“ einen vorhandenen
// Ansprechpartner. Er wird erst nach ausdrücklicher Bestätigung geändert oder
// reaktiviert; leere optionale Felder lassen seine Angaben stehen.
//
// Die Formulare ersetzen alle Angaben zugleich, auch die Anmeldeadresse. Sie senden
// deshalb den Stand mit, aus dem sie vorbelegt wurden.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { audit } from '@/server/actions/audit';
import { formRevision } from '@/server/actions/form-revision';
import type { ActionResult } from '@/server/actions/types';
import type { StaffCtx } from '@/server/actions/staff-action';
import { lockClientRowTx } from './row-lock';

export interface ContactInput {
  clientId: string;
  email: string;
  fullName: string;
  phone?: string | null;
  role?: string | null;
  /** Vorhandener Ansprechpartner, dessen Änderung die Rückfrage bestätigt hat. */
  confirmedContactId?: string | null;
  /** Ansprechpartner, dessen Angaben das Formular vorbelegt hat: Leeren heißt hier entfernen. */
  prefilledContactId?: string | null;
  /** Stand dieser Vorbelegung (`contactRevision`). */
  prefilledRevision?: string | null;
}

/** Vergleichswert der Angaben, die ein Formular vorbelegt und ersetzt. */
export function contactRevision({
  fullName,
  email,
  phone,
  role,
}: {
  fullName: string;
  email: string;
  phone: string | null;
  role: string | null;
}): string {
  return formRevision({ fullName, email, phone, role });
}

export interface ExistingContact {
  id: string;
  active: boolean;
}

/** Rückfrage: Die E-Mail gehört schon zu einem Ansprechpartner dieses Mandanten. */
export interface ExistingContactConflict extends ActionResult {
  ok: false;
  error: string;
  existingContact: ExistingContact;
}

export interface SavedContact {
  ok: true;
  id: string;
  email: string;
}

function existingContactConflict(existing: {
  id: string;
  fullName: string;
  active: boolean;
}): ExistingContactConflict {
  return {
    ok: false,
    errorCode: 'CONFLICT',
    error: existing.active
      ? `Mit dieser E-Mail ist bereits ${existing.fullName} als Ansprechpartner hinterlegt.`
      : `Mit dieser E-Mail ist bereits ${existing.fullName} als Ansprechpartner hinterlegt, aber deaktiviert.`,
    existingContact: { id: existing.id, active: existing.active },
  };
}

/** Der Zugriff auf den Mandanten ist vom Aufrufer bereits geprüft. */
export async function saveContactTx(
  tx: TxClient,
  g: Pick<StaffCtx, 'tenantId' | 'ctx'>,
  input: ContactInput,
  auditExtra: Record<string, unknown> = {},
): Promise<SavedContact | ExistingContactConflict> {
  const { clientId, fullName } = input;
  const email = input.email.trim().toLowerCase();
  const phone = input.phone?.trim() || null;
  const role = input.role?.trim() || null;

  await lockClientRowTx(tx, clientId);
  const existing = await tx.clientContact.findFirst({
    where: { tenantId: g.tenantId, clientId, email },
  });
  if (!existing) {
    const contact = await tx.clientContact.create({
      data: { tenantId: g.tenantId, clientId, email, fullName, phone, role },
    });
    await audit(tx, g, {
      action: 'client_contact.create',
      resourceType: 'client_contact',
      resourceId: contact.id,
      after: { email, fullName, phone, role, clientId, ...auditExtra },
    });
    return { ok: true, id: contact.id, email };
  }

  const prefilled =
    existing.active &&
    existing.id === input.prefilledContactId &&
    contactRevision(existing) === input.prefilledRevision;
  if (!prefilled && existing.id !== input.confirmedContactId) {
    return existingContactConflict(existing);
  }
  const next = {
    fullName,
    phone: phone ?? (prefilled ? null : existing.phone),
    role: role ?? (prefilled ? null : existing.role),
    active: true,
  };
  await tx.clientContact.update({
    where: { id: existing.id },
    data: {
      ...next,
      // ACCESS-TENANT-RLS-001: Ein reaktivierter Zugang belebt früher
      // ausgegebene Kalender-Adressen nicht wieder.
      ...(existing.active ? {} : { icalTokenVersion: { increment: 1 } }),
    },
  });
  await audit(tx, g, {
    action: 'client_contact.update',
    resourceType: 'client_contact',
    resourceId: existing.id,
    before: {
      fullName: existing.fullName,
      phone: existing.phone,
      role: existing.role,
      active: existing.active,
    },
    after: { ...next, email, clientId, ...auditExtra },
  });
  return { ok: true, id: existing.id, email };
}
