// =============================================================================
// Bestätigungen durch erneute Anmeldung (Step-up), Tabelle staff_step_up_grant
//
// Fachkatalog: FIBU-POST-STEPUP-001
//
// Die Anwendung (apps/web/src/server/auth/step-up.ts) prüft den zweiten
// Faktor und legt danach mit insertStaffStepUpGrant() eine Bestätigung an.
// Die kritische Aktion löst sie mit consumeStaffStepUpGrant() in ihrer eigenen
// Transaktion ein; für fibu ist das die Transaktion, in der die Konsole die
// Akteursbestätigung mit dem Claim `stp` ausstellt (F5, ADR 0016). Beide Funktionen laufen in einer Tenant-Transaktion der
// App-Rolle; RLS beschränkt sie auf die eigenen Zeilen der handelnden Person.
//
// Zeiten stammen ausschließlich von der Datenbankuhr: `confirmed_at` per
// Default, `expires_at` relativ dazu, Ablauf und Einlösen per
// clock_timestamp(). Der Trigger staff_step_up_grant_consume_once lässt als
// einzige Änderung das einmalige Einlösen einer noch gültigen Bestätigung zu.
// =============================================================================

import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

export type StaffStepUpMethod = 'totp' | 'security_key' | 'dev_skip_totp';

/** Obergrenze der Gültigkeit; die Tabelle erzwingt sie per CHECK. */
export const STAFF_STEP_UP_MAX_TTL_SECONDS = 15 * 60;

const ACTION_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/;
const SESSION_REF_PATTERN = /^[0-9a-f]{64}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const METHODS: ReadonlySet<string> = new Set(['totp', 'security_key', 'dev_skip_totp']);

/** Wofür und für wen eine Bestätigung gilt. */
export interface StaffStepUpBinding {
  tenantId: string;
  staffUserId: string;
  /** SHA-256 (hex) über die Sitzungsmerkmale, berechnet von der Anwendung. */
  sessionRef: string;
  /** Aktionsschlüssel aus dem Vertrag (STP_AKTIONEN), z. B. FIBU_BATCH_POST. */
  action: string;
}

export interface IssuedStaffStepUpGrant {
  id: string;
  confirmedAt: Date;
  expiresAt: Date;
}

export interface ConsumedStaffStepUpGrant {
  id: string;
  method: StaffStepUpMethod;
  confirmedAt: Date;
  consumedAt: Date;
}

function assertBinding(binding: StaffStepUpBinding): void {
  if (
    !UUID_PATTERN.test(binding.tenantId) ||
    !UUID_PATTERN.test(binding.staffUserId) ||
    !SESSION_REF_PATTERN.test(binding.sessionRef) ||
    !ACTION_PATTERN.test(binding.action)
  ) {
    throw new TypeError('Ungültige Bindung einer Step-up-Bestätigung.');
  }
}

/** Legt eine offene Bestätigung an; gültig `ttlSeconds` ab jetzt (Datenbankuhr). */
export async function insertStaffStepUpGrant(
  tx: Tx,
  input: StaffStepUpBinding & { method: StaffStepUpMethod; ttlSeconds: number },
): Promise<IssuedStaffStepUpGrant> {
  assertBinding(input);
  if (!METHODS.has(input.method)) throw new TypeError('Unbekannte Step-up-Methode.');
  if (
    !Number.isSafeInteger(input.ttlSeconds) ||
    input.ttlSeconds < 1 ||
    input.ttlSeconds > STAFF_STEP_UP_MAX_TTL_SECONDS
  ) {
    throw new RangeError('Ungültige Gültigkeitsdauer einer Step-up-Bestätigung.');
  }
  const rows = await tx.$queryRaw<IssuedStaffStepUpGrant[]>`
    INSERT INTO public."staff_step_up_grant"
      ("tenant_id", "staff_user_id", "action", "session_ref", "method", "expires_at")
    VALUES (
      ${input.tenantId}::uuid,
      ${input.staffUserId}::uuid,
      ${input.action},
      ${input.sessionRef},
      ${input.method},
      CURRENT_TIMESTAMP + make_interval(secs => ${input.ttlSeconds}::int)
    )
    RETURNING "id"::text AS "id", "confirmed_at" AS "confirmedAt", "expires_at" AS "expiresAt"
  `;
  const row = rows[0];
  if (!row) throw new Error('Step-up-Bestätigung wurde nicht angelegt.');
  return row;
}

/**
 * Löst die jüngste offene, noch gültige Bestätigung genau dieser Bindung ein.
 * `null`, wenn keine vorliegt (abgelaufen, schon eingelöst, andere Person,
 * Sitzung oder Aktion). Zwei parallele Einlösungen derselben Bestätigung
 * serialisiert die Zeilensperre; die zweite findet danach nichts mehr.
 */
export async function consumeStaffStepUpGrant(
  tx: Tx,
  binding: StaffStepUpBinding,
): Promise<ConsumedStaffStepUpGrant | null> {
  assertBinding(binding);
  const rows = await tx.$queryRaw<ConsumedStaffStepUpGrant[]>`
    UPDATE public."staff_step_up_grant" AS g
       SET "consumed_at" = clock_timestamp()
     WHERE g."id" = (
             SELECT c."id"
               FROM public."staff_step_up_grant" AS c
              WHERE c."tenant_id" = ${binding.tenantId}::uuid
                AND c."staff_user_id" = ${binding.staffUserId}::uuid
                AND c."session_ref" = ${binding.sessionRef}
                AND c."action" = ${binding.action}
                AND c."consumed_at" IS NULL
                AND c."expires_at" > clock_timestamp()
              ORDER BY c."confirmed_at" DESC, c."id"
              LIMIT 1
                FOR UPDATE
           )
       AND g."consumed_at" IS NULL
    RETURNING g."id"::text AS "id", g."method" AS "method",
              g."confirmed_at" AS "confirmedAt", g."consumed_at" AS "consumedAt"
  `;
  const row = rows[0];
  if (!row) return null;
  if (!METHODS.has(row.method)) throw new Error('Unbekannte Step-up-Methode in der Datenbank.');
  return row;
}
