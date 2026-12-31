// =============================================================================
// RBAC-Helper für Staff-Server-Actions und API-Routen.
//
// Bisher haben einzelne Actions ihre Rolle-Checks selbst gemacht (oder gar
// nicht). Hier zentral, damit Drift unmöglich wird und alle Actions denselben
// Fehlermeldungs-Text liefern.
//
// Reine Regeln: Die Sitzung kommt als Argument. Die Einstiege, die sie selbst
// lesen (`requireStaffSession`, `requireClientAccess`), stehen in ./staff-gate.
// Dieses Modul lädt die Staff-Anmeldung deshalb nicht; auch gemeinsame Module und
// das Portal dürfen es benutzen (portal-importgrenze.test.ts).
//
// Server Actions, die per `_prev/formData`-Pattern Ergebnis-Objekte liefern,
// fangen die Errors und mappen sie auf `{ ok: false, error }`. API-Routen
// können sie zu 401/403 mappen.
// =============================================================================

import { cache } from 'react';
import type { ClientResponsibilityRole, Prisma as PrismaTypes } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { filterStaffAccessClientTx as filterStaffAccessClientSharedTx } from '@taxtronik/db/staff-client-access';
import { ForbiddenError } from '@/server/actions/action-error';
import { decideClientAccess, readAccessPolicyTx } from '@/server/settings/access-policy';
import { readLayoutSettingsSourceWith } from '@/server/settings/layout-settings';
import { isUuid } from '@/lib/uuid';
import type { ClientAccessWhere } from './client-access-filter';
import type { StaffSession } from './staff';

// Fehlerklassen und Fehler-Mapping liegen ohne Auth-/Session-Imports in
// server/actions (testbar mit dem echten Mapping); hier re-exportiert, damit
// bestehende Importpfade stabil bleiben.
export { ForbiddenError, UnauthorizedError } from '@/server/actions/action-error';
export {
  toActionError,
  UNEXPECTED_ACTION_ERROR,
  type ActionErrorResult,
} from '@/server/actions/to-action-error';

/**
 * Bewusst UI-taugliche Domänen-Fehlermeldung (z. B. „Name bereits vergeben.").
 * `toActionError` reicht die Message durch — im Gegensatz zu unerwarteten Fehlern,
 * die generisch ersetzt werden (kein Leak von Internals). Ersetzt das frühere
 * `throw new Error(...)` + `return (e as Error).message`-Muster.
 */
export { ActionError } from '@/server/actions/action-error';

export function isStaffAdmin(session: StaffSession | null | undefined): boolean {
  if (!session?.user?.roles) return false;
  return session.user.roles.some((r) => r === 'ADMIN' || r === 'PARTNER');
}

// iter87: granulare Einzelrechte — EINZIGE Quelle in lib/staff-permissions.ts
// (reines Daten-Modul, auch im Client-Bundle/Unit-Test ohne @prisma/client
// nutzbar). Hier nur re-exportiert, damit bestehende Importpfade stabil bleiben.
export type { StaffPermissionName } from '@/lib/staff-permissions';
import type { StaffPermissionName } from '@/lib/staff-permissions';

/**
 * Einzelrecht-Prüfung: ADMIN/PARTNER haben implizit ALLE Rechte (kleine
 * Kanzleien arbeiten ohne Grants weiter), EMPLOYEE braucht den expliziten
 * Grant (staff_permission, von Admins vergeben und auditiert).
 */
export function hasStaffPermission(
  session: StaffSession | null | undefined,
  permission: StaffPermissionName,
): boolean {
  if (isStaffAdmin(session)) return true;
  return session?.user?.permissions?.includes(permission) ?? false;
}

/**
 * Zentrale Mandanten-Zugriffsprüfung (alle Module). Entkoppelt „zuarbeiten" von
 * „verantwortlich sein": im OPEN-Modell (Default) darf jeder aktive Mitarbeiter
 * an jedem nicht-vertraulichen Mandanten arbeiten; `ClientResponsibility` ist nur
 * noch Zuständigkeit/Filter. Existiert der Mandant nicht (oder anderer Tenant via
 * RLS) → kein Zugriff.
 *
 * Durchgesetzt wird die Policy überall, wo client-gebundene Inhalte das System
 * verlassen: Subsumtions-Workspace/-Export sowie die Staff-API-Routen für
 * Dokument-Download/-Preview, Bulk-ZIP, DATEV-Belege-Export, XRechnung/ZUGFeRD,
 * globale Suche und CSV-Exporte (Mandanten/Rechnungen/Anforderungen).
 *
 * Diese Fassung ist für Seiten: Sie läuft in der Transaktion der Layout-Einstellungen,
 * aus denen auch das Zugriffsmodell kommt. Actions und Routen prüfen mit
 * `canAccessClientTx` oder `requireClientAccess`.
 */
export async function canAccessClient(session: StaffSession, clientId: string): Promise<boolean> {
  const { tenantId, staffId } = session.user;
  const { extra } = await readLayoutSettingsSourceWith(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    (tx) => canAccessClientTx(tx, session, clientId),
  );
  viewDecision(tenantId, staffId, clientId).allowed = extra;
  return extra;
}

/** Urteil von `canAccessClient` in dieser Anfrage. Ohne Render ist es immer leer. */
const viewDecision = cache(
  (_tenantId: string, _staffId: string, _clientId: string): { allowed?: boolean } => ({}),
);

/**
 * Backstop der Loader einer Mandantenseite: das Urteil des Seiten-Guards aus derselben
 * Anfrage; hat er nicht geprüft, prüft dieser Aufruf selbst. Nur zum Anzeigen, schreibende
 * Wege nehmen `assertClientAccessTx`.
 */
export async function canViewClientTx(
  tx: TxClient,
  session: StaffSession,
  clientId: string,
): Promise<boolean> {
  const { tenantId, staffId } = session.user;
  const { allowed } = viewDecision(tenantId, staffId, clientId);
  return allowed ?? (await canAccessClientTx(tx, session, clientId));
}

/**
 * Dieselbe Prüfung auf einer BESTEHENDEN Tx — für Actions und Routen, die den
 * Check in dieselbe Transaktion wie ihren Objekt-Lookup legen wollen (kein
 * zweiter Tenant-Kontext, und der Audit-Eintrag entsteht erst NACH bestandenem
 * Check).
 */
export async function canAccessClientTx(
  tx: TxClient,
  session: StaffSession,
  clientId: string,
): Promise<boolean> {
  if (!isUuid(clientId)) return false;
  const { tenantId, staffId } = session.user;
  const isAdmin = isStaffAdmin(session);
  const mode = isAdmin
    ? 'OPEN'
    : (await readAccessPolicyTx(tx, tenantId, staffId)).clientAccessMode;
  const isResponsible = async () =>
    (await tx.clientResponsibility.findFirst({
      where: { tenantId, clientId, staffId, role: { in: RESPONSIBLE_ROLES } },
      select: { id: true },
    })) !== null;
  // RESTRICTED entscheidet allein die Zuordnung; ihr Fremdschlüssel belegt den Mandanten
  // in dieser Kanzlei.
  if (mode === 'RESTRICTED') return isResponsible();
  const client = await tx.client.findUnique({
    where: { id: clientId, tenantId },
    select: { vertraulich: true },
  });
  if (!client) return false;
  return decideClientAccess({
    isAdmin,
    mode,
    vertraulich: client.vertraulich,
    // Nur abfragen, wenn die Zuordnung entscheiden kann.
    isResponsible: !isAdmin && client.vertraulich && (await isResponsible()),
  });
}

/**
 * Wie `canAccessClientTx`, aber für einen ANDEREN Mitarbeiter — es liegt also
 * keine Session vor, sondern nur dessen ID.
 *
 * Gebraucht beim Zuweisen: wer eine Markierung delegiert, darf sie nicht an
 * jemanden geben, der den Mandanten gar nicht sehen darf. Die Delegation prüfte
 * bisher nur, dass der Empfänger ein aktiver Mitarbeiter DIESES Tenants ist —
 * bei einem vertraulichen Mandanten konnte man damit an Unbefugte zuweisen,
 * und die Wiedervorlage trägt ein wörtliches Zitat aus dem Sachverhalt.
 */
export async function canOtherStaffAccessClientTx(
  tx: TxClient,
  tenantId: string,
  staffId: string,
  clientId: string,
): Promise<boolean> {
  const erlaubt = await filterStaffAccessClientTx(tx, tenantId, [staffId], clientId);
  return erlaubt.has(staffId);
}

/**
 * Batch-Variante von `canOtherStaffAccessClientTx`: entscheidet fuer VIELE
 * Mitarbeiter-IDs auf einmal, wer den Mandanten sehen darf.
 *
 * Der Subsumtions-Guard filtert damit die Zuweisungs-Liste mit einer Abfrage,
 * unabhaengig von der Teamgroesse. Zu einem Mandanten, den die handelnde Person
 * selbst nicht oeffnen darf, bleibt die Antwort leer.
 */
export async function filterStaffAccessClientTx(
  tx: TxClient,
  tenantId: string,
  staffIds: readonly string[],
  clientId: string,
): Promise<Set<string>> {
  return filterStaffAccessClientSharedTx(tx, tenantId, staffIds, clientId);
}

/** Längere Listen gehen als Relationsfilter an die Datenbank. */
export const CLIENT_ACCESS_LIST_LIMIT = 1000;

const RESPONSIBLE_ROLES: ClientResponsibilityRole[] = ['BERUFSTRAEGER', 'HAUPTBEARBEITER'];

async function ownClientIdsTx(tx: TxClient, tenantId: string, staffId: string): Promise<string[]> {
  // Gruppiert statt gelistet: Damit reicht der Index ohne Blick in die Tabelle.
  const rows = await tx.clientResponsibility.groupBy({
    by: ['clientId'],
    where: { tenantId, staffId, role: { in: RESPONSIBLE_ROLES } },
    orderBy: { clientId: 'asc' },
    take: CLIENT_ACCESS_LIST_LIMIT + 1,
  });
  return rows.map((row) => row.clientId);
}

/**
 * Gesperrte Mandanten im Modus OPEN: vertraulich ohne eigene Zuordnung. RLS verbirgt sie
 * auch vor dieser Abfrage, darum kommt die Liste der Datenbank dazu. Beide Quellen
 * zusammen, damit der Filter auch dann sperrt, wenn eine der beiden versagt. `null`, wenn
 * die Datenbank einen anderen Umfang sieht als OPEN; dann entscheidet der Relationsfilter.
 */
async function lockedClientIdsTx(
  tx: TxClient,
  tenantId: string,
  staffId: string,
): Promise<string[] | null> {
  const [row] = await tx.$queryRaw<Array<{ scope: string | null; ids: string[] }>>`
    SELECT app.client_scope() AS scope, (
      app.client_scope_list() || ARRAY(
        SELECT client.id
          FROM client
         WHERE client.tenant_id = ${tenantId}::uuid
           AND client.vertraulich
           AND client.id <> ALL (ARRAY(
             SELECT responsibility.client_id
               FROM client_responsibility responsibility
              WHERE responsibility.tenant_id = ${tenantId}::uuid
                AND responsibility.staff_id = ${staffId}::uuid
                AND responsibility.role IN ('BERUFSTRAEGER', 'HAUPTBEARBEITER')
           ))
      )
    )::text[] AS ids`;
  return row?.scope === 'EXCEPT' || row?.scope === 'ALL' ? [...new Set(row.ids)] : null;
}

/**
 * Sichtbare Mandanten als Prisma-Bedingung auf `client` — für Mengen-Endpunkte
 * (Listen, Suche, CSV-Exporte, Bulk-ZIP, Dashboard), die nicht pro Treffer
 * `canAccessClient` rufen können. Mandantengebundene Modelle hängen sie über
 * die Helfer aus client-access-filter.ts an:
 *  - Admin/Partner → `{}` (keine Einschränkung, keine Query).
 *  - OPEN: alle außer vertraulichen Mandanten ohne eigene Zuordnung.
 *  - RESTRICTED: nur Mandanten mit eigener Zuordnung.
 * Semantik exakt wie `decideClientAccess` (Zuordnung = Berufsträger/
 * Hauptbearbeiter via ClientResponsibility). Beide Listen sind kurz, weil im Modus
 * RESTRICTED die eigenen und nicht die gesperrten Mandanten darin stehen; ab
 * `CLIENT_ACCESS_LIST_LIMIT` filtert PostgreSQL über die Responsibility-Relation. Die
 * Liste gilt nur für die laufende Anfrage und nie anstelle der Policies.
 */
export async function accessibleClientsWhereFor(
  tx: TxClient,
  session: StaffSession,
): Promise<ClientAccessWhere> {
  if (isStaffAdmin(session)) return {};
  const { tenantId, staffId } = session.user;
  const policy = await readAccessPolicyTx(tx, tenantId, staffId);
  const responsibility: PrismaTypes.ClientWhereInput = {
    responsibilities: { some: { staffId, role: { in: RESPONSIBLE_ROLES } } },
  };
  if (policy.clientAccessMode === 'RESTRICTED') {
    const own = await ownClientIdsTx(tx, tenantId, staffId);
    return own.length <= CLIENT_ACCESS_LIST_LIMIT ? { id: { in: own } } : responsibility;
  }
  const locked = await lockedClientIdsTx(tx, tenantId, staffId);
  return locked && locked.length <= CLIENT_ACCESS_LIST_LIMIT
    ? { id: { notIn: locked } }
    : { OR: [{ vertraulich: false }, responsibility] };
}

/**
 * Wie `requireClientAccess`, aber auf einer BESTEHENDEN Tenant-Tx und mit einer
 * bereits vorhandenen Session — für mutierende Server-Actions, die das
 * Vertraulich-/RESTRICTED-Ventil (Mandantentrennung INNERHALB der Kanzlei)
 * durchsetzen müssen. Der Layout-Guard (`canAccessClient` im Seiten-Layout)
 * schützt Server-Actions NICHT, weil diese als direkte POSTs am Layout
 * vorbeilaufen. Die Datenbank verbirgt gesperrte Mandanten zwar auch, liefert dann
 * aber weniger Zeilen statt einer Meldung (`updateMany` ändert 0). Daher als
 * ERSTE Anweisung im Tenant-Tx-Callback jeder mutierenden Client-Action rufen,
 * bevor Zielobjekte gelesen/geschrieben werden. Wirft `ForbiddenError`
 * (→ `toActionError` mappt es auf `{ ok:false, error }`).
 */
export async function assertClientAccessTx(
  tx: TxClient,
  session: StaffSession,
  clientId: string,
): Promise<void> {
  if (!(await canAccessClientTx(tx, session, clientId))) {
    throw new ForbiddenError('Kein Zugriff auf diesen Mandanten.');
  }
}

/**
 * Darf dieser Mitarbeiter am Mandanten SCHREIBEN — im Unterschied zum blossen
 * Zugang?
 *
 * `canAccessClientTx` beantwortet nur „darf hinsehen" und spart die
 * Responsibility-Query im OPEN-Normalfall bewusst ein. Fuer Schreibrechte ist
 * genau diese Zuordnung aber die Bedingung, also wird sie hier immer gefragt.
 * Dieselbe Regel wie die Nav-Pill auf der Mandantenseite (`canSubsumtion`).
 */
export async function canWriteClientTx(
  tx: TxClient,
  session: StaffSession,
  clientId: string,
): Promise<boolean> {
  return hasClientWriteTarget(
    tx,
    session.user.tenantId,
    session.user.staffId,
    clientId,
    isStaffAdmin(session),
  );
}

/**
 * Wie `canWriteClientTx`, aber ohne Session — fuer Aufrufer, die nur eine
 * Staff-ID haben (z. B. die Timeline mit `ctx.actorId`). Dieselbe Regel:
 * Admin/Partner oder BERUFSTRAEGER/HAUPTBEARBEITER-Zuordnung; Rollen werden
 * dafuer nachgeladen.
 */
export async function canStaffWriteClientTx(
  tx: TxClient,
  tenantId: string,
  staffId: string,
  clientId: string,
): Promise<boolean> {
  const staff = await tx.staffUser.findFirst({
    where: { id: staffId, tenantId, active: true },
    select: { roles: { select: { role: true } } },
  });
  if (!staff) return false;
  return hasClientWriteTarget(
    tx,
    tenantId,
    staffId,
    clientId,
    staff.roles.some((r) => r.role === 'ADMIN' || r.role === 'PARTNER'),
  );
}

async function hasClientWriteTarget(
  tx: TxClient,
  tenantId: string,
  staffId: string,
  clientId: string,
  isAdmin: boolean,
): Promise<boolean> {
  if (!isUuid(clientId)) return false;
  return (
    (await tx.client.findUnique({
      where: {
        id: clientId,
        tenantId,
        ...(isAdmin
          ? {}
          : {
              responsibilities: {
                some: { staffId, role: { in: ['BERUFSTRAEGER', 'HAUPTBEARBEITER'] } },
              },
            }),
      },
      select: { id: true },
    })) !== null
  );
}
