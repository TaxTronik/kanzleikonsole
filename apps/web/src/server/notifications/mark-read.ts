import type { TxClient } from '@taxtronik/db';

/** Ein einzelner Hinweis oder alles, was bis zu diesem Zeitpunkt offen war. */
export type ReadScope = { id: string } | { until: Date };

/**
 * Hält je Person fest, dass sie kanzleiweite Hinweise (staffId null) gelesen hat.
 * Für die anderen bleiben sie offen; erst der erledigte Vorgang schließt sie über
 * `readAt` für alle. FOR SHARE wartet auf eine gleichzeitige erneute Meldung und
 * prüft danach deren Zeitpunkt; ihr Lesestand entsteht sonst ungesehen.
 */
export async function markSharedReadTx(
  tx: TxClient,
  staffId: string,
  scope: ReadScope,
  limit: number,
): Promise<number> {
  const id = 'id' in scope ? scope.id : null;
  const until = 'until' in scope ? scope.until.toISOString() : null;
  return tx.$executeRaw`
    INSERT INTO public.notification_read (tenant_id, notification_id, staff_id)
    SELECT shared.tenant_id, shared.id, ${staffId}::uuid
      FROM public.notification shared
     WHERE shared.tenant_id = app.current_tenant_id()
       AND shared.staff_id IS NULL
       AND shared.read_at IS NULL
       AND (${id}::uuid IS NULL OR shared.id = ${id}::uuid)
       AND (${until}::timestamptz IS NULL
            OR shared.created_at <= ${until}::timestamptz AT TIME ZONE 'UTC')
       AND NOT EXISTS (
         SELECT 1
           FROM public.notification_read seen
          WHERE seen.notification_id = shared.id
            AND seen.staff_id = ${staffId}::uuid
       )
     LIMIT ${limit}
       FOR SHARE OF shared
    ON CONFLICT DO NOTHING`;
}
