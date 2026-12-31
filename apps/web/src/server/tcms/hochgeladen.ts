import 'server-only';

// =============================================================================
// n8n-Ereignis `document.uploaded` für Nachweise, die die Kanzlei an einer
// Durchführung ablegt (Quelle `tcms-nachweis`). Uploads
// aus dem Portal meldet server/n8n/portal-events.ts. Es ist dasselbe
// Ereignis wie bei jedem anderen Upload – mit denselben Schlüsseln wie die
// Upload-Routen (`tenantId`, `documentId`, `clientId`, `classification`,
// `isGobd`) und der Quelle. Nie im Ereignis: Titel bzw. Dateiname, Inhalt,
// IDs oder Texte des Tax-CMS (Durchführung, Ereignis, Meldung).
//
// Erst nach dem Commit der Ablage (außerhalb jeder Transaktion); ein Fehler der
// Outbox bricht den abgeschlossenen Upload nicht ab (emitN8nEvent protokolliert
// und liefert WRITE_FAILED). Der Dedupe-Schlüssel je Dokument verhindert
// doppelte Ereignisse bei einer Wiederholung.
// =============================================================================

import { isGobdClassification } from '@taxtronik/storage';
import { emitN8nEvent } from '@/server/n8n/emit';

export async function tcmsDokumentHochgeladen(a: {
  tenantId: string;
  mandantId: string;
  dokumentId: string;
  classification: string;
}): Promise<void> {
  await emitN8nEvent(
    'document.uploaded',
    {
      tenantId: a.tenantId,
      documentId: a.dokumentId,
      classification: a.classification,
      clientId: a.mandantId,
      isGobd: isGobdClassification(a.classification),
      source: 'tcms-nachweis',
    },
    { tenantId: a.tenantId, dedupeKey: `document.uploaded:${a.dokumentId}` },
  );
}
