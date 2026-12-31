// =============================================================================
// n8n-Outbox — Web-Adapter um den geteilten Enqueue-Kern.
//
// Die Zielauflösung (Connection/Subscription/Legacy-Routing) lebt jetzt in
// @taxtronik/n8n-shared/outbox-enqueue, damit auch der Worker Events
// emittieren kann (Auto-Anforderungen aus Steuerterminen). Hier bleibt nur
// die Web-Infrastruktur: der Systemkontext der Kanzlei (App-Rolle, RLS),
// Web-Logger und der withTimeout-gedeckelte BullMQ-Add.
//
// Erst nach dem Commit der fachlichen Transaktion aufrufen: Die Outbox öffnet
// eigene Transaktionen und wartete innerhalb einer offenen auf eine zweite
// Verbindung aus demselben Pool.
// =============================================================================

import type { N8nEventName } from '@taxtronik/n8n-shared';
import {
  enqueueN8nEventCore,
  type N8nEnqueueOptions,
  type N8nEnqueueResult,
  type N8nEnqueueStatus,
} from '@taxtronik/n8n-shared/outbox-enqueue';
import { n8nDeliveryJob } from '@taxtronik/n8n-shared/delivery-job';
import { withSystemContext } from '@taxtronik/db/tenant-context';
import { log } from '@/server/logger';
import { withTimeout } from '@/lib/with-timeout';
import { getN8nDeliverQueue } from './queue';

export type { N8nEnqueueOptions, N8nEnqueueResult, N8nEnqueueStatus };

export async function enqueueN8nEvent(
  event: N8nEventName,
  payload: Record<string, unknown>,
  opts: N8nEnqueueOptions,
): Promise<N8nEnqueueResult> {
  return enqueueN8nEventCore(
    {
      transaction: withSystemContext,
      log,
      // Timeout-gedeckelt: bei Redis-Ausfall/Reconnect parkt ioredis den
      // Befehl in der Offline-Queue und das add()-Promise resolved/rejected
      // NIE — Server Actions (z. B. GwG-Verifikation) hingen dadurch
      // minutenlang nach bereits committeter Transaktion. Der Reconcile-Job
      // sammelt stuck PENDING-Deliveries ohnehin alle 5 Minuten ein.
      enqueueDelivery: (deliveryId) => {
        const job = n8nDeliveryJob(deliveryId);
        return withTimeout(getN8nDeliverQueue().add(job.name, job.data, job.opts), 2_000);
      },
    },
    event,
    payload,
    opts,
  );
}
