// =============================================================================
// Prisma-Filter aus der Mandanten-Sichtbarkeitsregel.
//
// `accessibleClientsWhereFor` (rbac.ts) liefert die Regel als Bedingung auf `client`,
// in aller Regel als kurze ID-Liste: eigene Mandanten (RESTRICTED) oder gesperrte
// vertrauliche (OPEN), nie der halbe Bestand. Die Helfer hier hängen sie an
// mandantengebundene Modelle. `withClientAccess` und `optionalClientAccessFilter` prüfen
// direkt `client_id`; über die Relation läse PostgreSQL zu jeder Zeile `client` samt
// dessen Policy ein zweites Mal. Lange Listen kommen als Relationsfilter.
//
// Reine Funktionen ohne Session-/DB-Import: Loader, Widgets und ihre Unit-Tests
// brauchen dafür kein Mock von rbac.ts.
// =============================================================================

import type { Prisma } from '@prisma/client';

/** Ergebnis von `accessibleClientsWhereFor`; `{}` heißt: keine Einschränkung (Admin/Partner). */
export type ClientAccessWhere = Prisma.ClientWhereInput;

/** Bedingung auf `client_id`, wenn die Regel nur aus einer ID-Liste besteht. */
type ClientIdCondition = { in: string[] } | { notIn: string[] };

function idCondition(access: ClientAccessWhere | undefined): ClientIdCondition | null {
  const { id, ...rest } = access ?? {};
  if (id === null || typeof id !== 'object' || Object.keys(rest).length > 0) return null;
  const { in: only, notIn: except, ...other } = id;
  if (Object.keys(other).length > 0) return null;
  if (Array.isArray(only) && except === undefined) return { in: only };
  if (Array.isArray(except) && only === undefined) return { notIn: except };
  return null;
}

/** Mandanten aus `ids`, die die Regel zulässt, als Bedingung auf `client`. */
export function clientsAmong(ids: string[], access: ClientAccessWhere): Prisma.ClientWhereInput {
  const condition = idCondition(access);
  if (!condition) return { AND: [{ id: { in: ids } }, access] };
  const listed = new Set('in' in condition ? condition.in : condition.notIn);
  return { id: { in: ids.filter((id) => listed.has(id) === 'in' in condition) } };
}

function restricts(where: Prisma.ClientWhereInput | undefined): where is Prisma.ClientWhereInput {
  return where !== undefined && Object.keys(where).length > 0;
}

/**
 * `client`-Filter für Modelle mit Pflicht-Mandant. Weitere Mandantenbedingungen
 * (Zuständigkeit, Suchbegriff) werden im SELBEN Schlüssel per AND verbunden: ein
 * zweiter `client`-Schlüssel im Objektliteral würde den Zugriffsfilter sonst still
 * überschreiben.
 */
export function clientAccessFilter(
  access: ClientAccessWhere | undefined,
  ...more: Array<Prisma.ClientWhereInput | undefined>
): { client?: Prisma.ClientWhereInput } {
  const parts = [access, ...more].filter(restricts);
  if (parts.length === 0) return {};
  return { client: parts.length === 1 ? parts[0] : { AND: parts } };
}

export type WithClientAccess<W> =
  W | { AND: Array<W | { clientId: ClientIdCondition } | { client?: Prisma.ClientWhereInput }> };

/**
 * Bedingungen einer Liste samt Mandantenfilter für Modelle mit Pflicht-Mandant. Der
 * Filter umschließt `where`, statt ein weiterer Schlüssel darin zu sein: So überschreibt
 * er weder ein `clientId` oder `AND` der Seite noch die Seite ihn. Ohne Einschränkung
 * (Admin/Partner) bleibt `where`, wie es ist.
 */
export function withClientAccess<W extends object>(
  where: W,
  access: ClientAccessWhere | undefined,
  ...more: Array<Prisma.ClientWhereInput | undefined>
): WithClientAccess<W> {
  const ids = idCondition(access);
  const relation = clientAccessFilter(ids ? undefined : access, ...more);
  if (!ids && !relation.client) return where;
  return {
    AND: [where, ...(ids ? [{ clientId: ids }] : []), ...(relation.client ? [relation] : [])],
  };
}

/**
 * Für Modelle mit nullable `clientId` (Termine, Telefonzettel, Zeiteinträge,
 * Kanzlei-Dokumente, interne Wiedervorlagen): Datensätze ohne Mandantenbezug
 * bleiben sichtbar. Liefert ein `OR`; neben weiteren OR-Bedingungen im `AND`
 * einsetzen.
 */
export function optionalClientAccessFilter(access: ClientAccessWhere | undefined): {
  OR?: Array<{ clientId: null | ClientIdCondition } | { client: Prisma.ClientWhereInput }>;
} {
  if (!restricts(access)) return {};
  const ids = idCondition(access);
  return { OR: [{ clientId: null }, ids ? { clientId: ids } : { client: access }] };
}
