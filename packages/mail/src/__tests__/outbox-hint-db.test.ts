// =============================================================================
// Ressourcentypen eines Hinweises: outbox-hint.ts und app.notification_resource_scope
// (Befund B4). Fachkatalog: ACCESS-NOTIFICATION-RECIPIENT-001
//
// Kennt die Datenbank einen Typ nicht, weist sie den Hinweis zu einer gescheiterten
// Mail ab, und die Kanzlei erfährt nichts davon.
// =============================================================================

import { expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { inProbewelt, KONTEXT, uuid } from '@taxtronik/db/testing/probewelt';
import { mailOutboxHintResource, NOTIFICATION_RESOURCE_TYPES } from '../outbox-hint';

vi.setConfig({ testTimeout: 60_000 });

dbSuite('Ressourcentypen eines Mail-Hinweises', () => {
  it('die Datenbank kennt jeden Typ, auch den Ersatz für unbekannte', async () => {
    const [tenantId] = KONTEXT.system;
    const clientId = uuid('vertraulich', 'client');
    const typen = [...NOTIFICATION_RESOURCE_TYPES, 'unbekannt'].map((typ) =>
      mailOutboxHintResource({
        tenantId,
        clientId,
        resourceType: typ,
        resourceId: uuid('vertraulich', typ),
      }),
    );
    const urteile = await inProbewelt(({ tx, als }) =>
      als('system', async () => {
        const ergebnis = [];
        for (const { resourceType, resourceId } of typen) {
          const [zeile] = await tx.$queryRaw<[{ bekannt: boolean; mandant: string | null }]>`
            SELECT resource_is_known AS bekannt, resolved_client_id::text AS mandant
              FROM app.notification_resource_scope(${tenantId}::uuid, ${resourceType}, ${resourceId})`;
          ergebnis.push({ typ: resourceType, ...zeile });
        }
        return ergebnis;
      }),
    );
    expect(urteile).toEqual(
      typen.map(({ resourceType }) => ({ typ: resourceType, bekannt: true, mandant: clientId })),
    );
  });
});
