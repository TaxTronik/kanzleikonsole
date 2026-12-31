import { eventHash } from '../chain';
import { genesisHash, type EvidenceTx } from '../recorder';

type Werte = [
  tenantId: string,
  actorType: string,
  actorId: string | null,
  action: string,
  resourceType: string,
  resourceId: string | null,
  before: string | null,
  after: string | null,
  ip: string | null,
  userAgent: string | null,
];

/**
 * Für Tests mit gestellter Uhr: `record()` trägt über diese Transaktion die Zeit der Anwendung
 * ein statt die der Datenbank. Die Zeile legt die Owner-Verbindung dazu selbst an; keine
 * Datenbankfunktion der Anwendung nimmt eine Zeit entgegen.
 */
export function mitGestellterUhr(tx: EvidenceTx): EvidenceTx {
  const eintragen = async (werte: Werte) => {
    const [tenantId, actorType, actorId, action, resourceType, resourceId, before, after] = werte;
    const [letzter] = await tx.$queryRaw<Array<{ hash: Buffer }>>`
      SELECT this_hash AS hash FROM audit_log
       WHERE tenant_id = ${tenantId}::uuid ORDER BY id DESC LIMIT 1`;
    const prevHash = letzter ? Buffer.from(letzter.hash) : genesisHash(tenantId);
    const occurredAt = new Date();
    const thisHash = eventHash(prevHash, {
      tenantId,
      occurredAt,
      actorType,
      actorId,
      action,
      resourceType,
      resourceId,
      before: before === null ? null : JSON.parse(before),
      after: after === null ? null : JSON.parse(after),
    });
    return tx.$queryRaw`
      INSERT INTO audit_log (tenant_id, occurred_at, actor_type, actor_id, action, resource_type,
                             resource_id, "before", "after", ip, user_agent, prev_hash, this_hash)
      VALUES (${tenantId}::uuid, ${occurredAt}, ${actorType}::audit_actor_type, ${actorId}::uuid,
              ${action}, ${resourceType}, ${resourceId}, ${before}::jsonb, ${after}::jsonb,
              ${werte[8]}::inet, ${werte[9]}, ${prevHash}, ${thisHash})
      RETURNING id, occurred_at AS "occurredAt", prev_hash AS "prevHash", this_hash AS "thisHash"`;
  };
  const $queryRaw = (teile: TemplateStringsArray, ...werte: unknown[]) =>
    teile[0]?.includes('app.audit_record(')
      ? eintragen(werte as Werte)
      : tx.$queryRaw(teile, ...werte);
  return {
    $queryRaw: $queryRaw as EvidenceTx['$queryRaw'],
    $queryRawUnsafe: tx.$queryRawUnsafe.bind(tx),
    $executeRaw: tx.$executeRaw.bind(tx),
  };
}
