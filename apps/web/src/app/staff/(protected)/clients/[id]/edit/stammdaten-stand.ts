import type { Client, ClientResponsibility } from '@taxtronik/db';

// Gespeicherte Angaben je Karte der Stammdatenseite. Seite und Actions bilden
// daraus denselben Vergleichswert (server/actions/form-revision.ts).

export const ADMIN_FIELDS_SELECT = {
  datevNo: true,
  addisonNo: true,
  invoiceEmail: true,
  priority: true,
  internalNotes: true,
  vertraulich: true,
} as const;

export const GWG_FIELDS_SELECT = {
  name: true,
  kind: true,
  street: true,
  postalCode: true,
  city: true,
  countryIso: true,
} as const;

function pick<K extends keyof Client>(client: Pick<Client, K>, select: Record<K, true>) {
  return Object.fromEntries((Object.keys(select) as K[]).map((key) => [key, client[key]])) as Pick<
    Client,
    K
  >;
}

export const adminFields = (client: Pick<Client, keyof typeof ADMIN_FIELDS_SELECT>) =>
  pick(client, ADMIN_FIELDS_SELECT);

export const gwgFields = (client: Pick<Client, keyof typeof GWG_FIELDS_SELECT>) =>
  pick(client, GWG_FIELDS_SELECT);

export function responsibilityIds(rows: Array<Pick<ClientResponsibility, 'staffId' | 'role'>>) {
  const ofRole = (role: ClientResponsibility['role']) =>
    rows
      .filter((row) => row.role === role)
      .map((row) => row.staffId)
      .sort();
  return {
    berufstraegerIds: ofRole('BERUFSTRAEGER'),
    hauptbearbeiterIds: ofRole('HAUPTBEARBEITER'),
  };
}
