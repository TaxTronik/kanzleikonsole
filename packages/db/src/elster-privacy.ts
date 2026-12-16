// =============================================================================
// Kenntnisnahme des Datenschutzhinweises vor der ersten ELSTER-Nutzung,
// Tabelle elster_privacy_acknowledgement
//
// Fachkatalog: ELSTER-PRIVACY-NOTICE-001
//
// docs/development/eric-integration.md, Abschnitt 2: einmalige, je Person
// bestätigte Kenntnisnahme vor der ersten Nutzung der ELSTER-Funktionen. Die
// Anwendung (apps/web/src/server/elster/privacy-notice.ts) zeigt den Hinweis,
// bindet die Bestätigung an den SHA-256 des angezeigten Textes und schreibt
// das Audit-Ereignis in derselben Transaktion. Beide Funktionen laufen in einer
// Tenant-Transaktion der App-Rolle; RLS beschränkt sie auf die eigenen Zeilen
// der handelnden Person. Den Zeitpunkt setzt die Datenbank.
// =============================================================================

import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;

export interface ElsterPrivacyBinding {
  tenantId: string;
  staffUserId: string;
  /** SHA-256 (hex, klein) des angezeigten Hinweistextes. */
  noticeSha256: string;
}

export interface ElsterPrivacyAcknowledgementRow {
  id: string;
  acknowledgedAt: Date;
}

function assertBinding(binding: ElsterPrivacyBinding): void {
  if (
    !UUID_PATTERN.test(binding.tenantId) ||
    !UUID_PATTERN.test(binding.staffUserId) ||
    !SHA256_PATTERN.test(binding.noticeSha256)
  ) {
    throw new TypeError('Ungültige Bindung einer ELSTER-Kenntnisnahme.');
  }
}

/** Bestehende Kenntnisnahme genau dieser Fassung durch diese Person, sonst `null`. */
export async function findElsterPrivacyAcknowledgement(
  tx: Tx,
  binding: ElsterPrivacyBinding,
): Promise<ElsterPrivacyAcknowledgementRow | null> {
  assertBinding(binding);
  const rows = await tx.$queryRaw<ElsterPrivacyAcknowledgementRow[]>`
    SELECT "id"::text AS "id", "acknowledged_at" AS "acknowledgedAt"
      FROM public."elster_privacy_acknowledgement"
     WHERE "tenant_id" = ${binding.tenantId}::uuid
       AND "staff_user_id" = ${binding.staffUserId}::uuid
       AND "notice_sha256" = ${binding.noticeSha256}
     LIMIT 1
  `;
  return rows[0] ?? null;
}

/**
 * Legt die Kenntnisnahme an. Liegt sie für diese Fassung schon vor, bleibt die
 * bestehende Zeile unverändert (`created: false`).
 */
export async function insertElsterPrivacyAcknowledgement(
  tx: Tx,
  binding: ElsterPrivacyBinding,
): Promise<ElsterPrivacyAcknowledgementRow & { created: boolean }> {
  assertBinding(binding);
  const rows = await tx.$queryRaw<ElsterPrivacyAcknowledgementRow[]>`
    INSERT INTO public."elster_privacy_acknowledgement"
      ("tenant_id", "staff_user_id", "notice_sha256")
    VALUES (${binding.tenantId}::uuid, ${binding.staffUserId}::uuid, ${binding.noticeSha256})
    ON CONFLICT ("tenant_id", "staff_user_id", "notice_sha256") DO NOTHING
    RETURNING "id"::text AS "id", "acknowledged_at" AS "acknowledgedAt"
  `;
  const created = rows[0];
  if (created) return { ...created, created: true };
  const existing = await findElsterPrivacyAcknowledgement(tx, binding);
  if (!existing) throw new Error('ELSTER-Kenntnisnahme wurde nicht angelegt.');
  return { ...existing, created: false };
}
