// =============================================================================
// Eintragen in die Prüfkette (audit_log), ohne Zeitstempeldienst.
//
// Nur die Datenbank hängt an: app.audit_record sperrt die Kette der Kanzlei, liest den
// Vorgänger, setzt die Uhrzeit und bildet
//   this_hash = SHA-256(prev_hash || canonical_json(event))
// (AUDIT-HASH-CHAIN-001). chain.ts rechnet dasselbe unabhängig davon nach.
//
// Genesis (kein Vorgänger):
//   prev_hash = SHA-256("taxtronik-genesis:" || tenant_id)
// =============================================================================

import { createHash } from 'node:crypto';
import type { PrismaClient, AuditActorType } from '@prisma/client';
import { chainValue } from './chain';

/** Transaktions-Client der Evidence-Funktionen (Prisma-Client oder interaktive TX). */
export type EvidenceTx = Pick<PrismaClient, '$queryRaw' | '$queryRawUnsafe' | '$executeRaw'>;

const GENESIS_PREFIX = Buffer.from('taxtronik-genesis:', 'utf8');

export interface AuditEventInput {
  tenantId: string;
  actorType: AuditActorType;
  actorId: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  userAgent?: string | null;
}

export interface RecordedEvent {
  id: bigint;
  occurredAt: Date;
  prevHash: Buffer;
  thisHash: Buffer;
}

export function genesisHash(tenantId: string): Buffer {
  return createHash('sha256').update(GENESIS_PREFIX).update(Buffer.from(tenantId, 'utf8')).digest();
}

/** jsonb-Fassung eines Inhalts; `chainValue` ist die Form, die auch die Prüfung hasht. */
function jsonInhalt(wert: unknown): string | null {
  const normalisiert = chainValue(wert);
  return normalisiert === null ? null : JSON.stringify(normalisiert);
}

export class AuditRecorder {
  /**
   * Schreibt einen Audit-Event in die Hash-Chain.
   *
   * MUSS innerhalb einer Transaktion aufgerufen werden, in der auch die
   * fachliche Schreiboperation läuft (Konsistenz garantiert).
   *
   * Beispiel:
   * ```ts
   * await prisma.$transaction(async (tx) => {
   *   const client = await tx.client.create({ data: ... });
   *   await evidence.record(tx, {
   *     tenantId, actorType: 'STAFF', actorId, action: 'client.create',
   *     resourceType: 'client', resourceId: client.id, after: client,
   *   });
   * });
   * ```
   */
  async record(tx: EvidenceTx, event: AuditEventInput): Promise<RecordedEvent> {
    const [eintrag] = await tx.$queryRaw<RecordedEvent[]>`
      SELECT id, occurred_at AS "occurredAt", prev_hash AS "prevHash", this_hash AS "thisHash"
        FROM app.audit_record(
          ${event.tenantId}::uuid, ${event.actorType}::public.audit_actor_type,
          ${event.actorId}::uuid, ${event.action}, ${event.resourceType},
          ${event.resourceId ?? null}, ${jsonInhalt(event.before)}::jsonb,
          ${jsonInhalt(event.after)}::jsonb, ${event.ip ?? null}::inet, ${event.userAgent ?? null}
        )`;
    // Prisma liefert bytea als Uint8Array; dessen toString('hex') ergäbe eine Zahlenliste.
    return {
      ...eintrag!,
      prevHash: Buffer.from(eintrag!.prevHash),
      thisHash: Buffer.from(eintrag!.thisHash),
    };
  }
}
