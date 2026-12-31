import 'server-only';

// =============================================================================
// Was die Konsole einem Prüferkonto selbst liest (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001, FIBU-NACHWEIS-001 (Konsole, ungeprüfte Entwürfe)
//
// Ein Prüferkonto hat keinen Mandantenzugriff (ACCESS-CLIENT-MODE-001). Den Umfang der
// Freigabe prüft fibu; der Aufrufer fragt vorher dort nach. Namen, Titel und Dateien
// liefern nur diese Funktionen der Datenbank, und nur einem aktiven Prüferkonto: den
// Namen nicht anonymisierter Mandanten, Dokumente mit offener Bindung an fibu.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import type { DeliveryDocument } from '@/server/documents/delivery';

/** Bindung eines Dokuments an fibu mit seinem Titel. */
export interface Bindungszeile {
  readonly dokumentId: string;
  readonly versionId: string;
  readonly abholungId: string | null;
  readonly titel: string;
}

/** Namen der angefragten Mandanten, soweit im Tenant vorhanden und nicht anonymisiert. */
export async function prueferMandantenTx(
  tx: TxClient,
  mandantIds: readonly string[],
): Promise<Map<string, string>> {
  const ids = [...new Set(mandantIds.map((id) => id.toLowerCase()))];
  if (ids.length === 0) return new Map();
  const zeilen = await tx.$queryRaw<Array<{ id: string; name: string }>>`
    SELECT client_id::text AS id, client_name AS name
      FROM app.fibu_auditor_clients(${ids}::uuid[])`;
  return new Map(zeilen.map((zeile) => [zeile.id, zeile.name]));
}

/** Offene Bindungen des Mandanten zu diesen Dokumenten oder Abholungen. */
export async function prueferBindungenTx(
  tx: TxClient,
  mandantId: string,
  dokumentIds: readonly string[],
  abholungIds: readonly string[],
): Promise<Bindungszeile[]> {
  return tx.$queryRaw<Bindungszeile[]>`
    SELECT document_id::text AS "dokumentId", document_version_id::text AS "versionId",
           abholung_id::text AS "abholungId", title AS titel
      FROM app.fibu_auditor_documents(
        ${mandantId}::uuid, ${[...dokumentIds]}::uuid[], ${[...abholungIds]}::uuid[])`;
}

interface Fassungszeile {
  id: string;
  title: string;
  documentMimeType: string;
  classification: DeliveryDocument['classification'];
  storageBucket: string;
  storageKey: string;
  storageVersionId: string | null;
  versionMimeType: string | null;
  sha256: DeliveryDocument['versions'][number]['sha256'];
  sizeBytes: bigint;
  scanStatus: string;
  scanCompletedAt: Date | null;
}

/** Offen gebundene, neueste Fassung zum Ausliefern; `null`, wenn es sie nicht gibt. */
export async function prueferFassungTx(
  tx: TxClient,
  bezug: { mandantId: string; dokumentId: string; versionId: string },
): Promise<DeliveryDocument | null> {
  const [zeile] = await tx.$queryRaw<Fassungszeile[]>`
    SELECT document_id::text AS id, title, document_mime_type AS "documentMimeType",
           classification, storage_bucket AS "storageBucket", storage_key AS "storageKey",
           storage_version_id AS "storageVersionId", version_mime_type AS "versionMimeType",
           sha256, size_bytes AS "sizeBytes", scan_status AS "scanStatus",
           scan_completed_at AS "scanCompletedAt"
      FROM app.fibu_auditor_document_version(
        ${bezug.mandantId}::uuid, ${bezug.dokumentId}::uuid, ${bezug.versionId}::uuid)`;
  if (!zeile) return null;
  const { id, title, documentMimeType, classification, versionMimeType, ...fassung } = zeile;
  return {
    id,
    title,
    mimeType: documentMimeType,
    classification,
    requiresPayrollAccess: false,
    clientId: bezug.mandantId,
    versions: [{ ...fassung, mimeType: versionMimeType }],
  };
}
