// =============================================================================
// Weg zurück auf eine Version, die den Bucket `staff-private` nicht kennt.
//
// Fachkatalog: DOC-OBJECT-LOCK-001, DOC-UPLOAD-JOURNAL-001
//
// interne-ablage-umzug legt interne Unterlagen und DSGVO-Pakete nach `staff-private`, die
// Speicherbereinigung löscht sie danach in `general`. Eine Sicherung von vor dem Umzug nennt für
// sie wieder `general`; die ältere Version sucht sie dort und nirgends sonst. Dieser Lauf legt
// jede dieser Dateien geprüft wieder dorthin.
//
// Er gilt vor und nach dem Einspielen der Sicherung:
//   - Nennt die Zeile `general`, ist die Kopie in `staff-private` überflüssig: Löscht die ältere
//     Version die Datei, bliebe sie dort liegen. Das Speicherjournal merkt sie zum Löschen vor.
//     Nach einem späteren Update zieht der Umzug die Datei erneut um.
//   - Nennt sie schon `staff-private`, belegt das Speicherjournal, dass die Datei aus `general`
//     kam. Der Eintrag wird wieder geöffnet: Bleibt es bei der neuen Version, löscht die
//     Speicherbereinigung die Datei dort wieder.
// =============================================================================

import { compensateStorageCommit } from '@taxtronik/db/storage-intent';
import {
  commitPreparedBytes,
  fetchVerifiedObjectBytes,
  getBucketForTier,
  type PreparedBytesCommit,
} from '@taxtronik/storage';
import { isMissingObject, StoredObjectError } from '@taxtronik/storage/errors';
import { log } from './logger';
import { prismaOwner } from './prisma-owner';

interface Datei {
  tenantId: string;
  storageKey: string;
  sha256: Uint8Array;
  sizeBytes: bigint;
  journalId: string | null;
}

/** Nur Spalten, die auch die Datenbank einer älteren Version hat. */
const ladeDateien = (alt: string, neu: string) => prismaOwner.$queryRaw<Datei[]>`
  WITH datei AS (
    SELECT d."tenant_id", v."storage_bucket", v."storage_key", v."sha256", v."size_bytes"
      FROM "document_version" v
      JOIN "document" d ON d."id" = v."document_id"
     WHERE d."classification"::text IN ('STAFF_PRIVATE', 'PERSONNEL')
       AND v."scan_status"::text <> 'PENDING'
    UNION ALL
    SELECT "tenant_id", "storage_bucket", "storage_key", "sha256", "size_bytes"
      FROM "dsgvo_export"
     WHERE "status"::text = 'DONE' AND "object_deleted_at" IS NULL AND "storage_key" IS NOT NULL
  )
  SELECT datei."tenant_id" AS "tenantId", datei."storage_key" AS "storageKey", datei."sha256",
         datei."size_bytes" AS "sizeBytes", journal."id" AS "journalId"
    FROM datei
    LEFT JOIN LATERAL (
      SELECT o."id" FROM "storage_orphan" o
       WHERE datei."storage_bucket" = ${neu} AND o."storage_bucket" = ${alt}
         AND o."storage_key" = datei."storage_key" AND o."source" = 'worker.interne-ablage-umzug'
       ORDER BY o."created_at" DESC LIMIT 1
    ) journal ON true
   WHERE datei."storage_bucket" = ${alt} OR journal."id" IS NOT NULL
   ORDER BY datei."storage_key"`;

/** `null`: Die Datei fehlt dort oder passt nicht zu ihrer Zeile. */
async function lies(bucket: string, datei: Datei): Promise<Buffer | null> {
  const { storageKey: key, sizeBytes, sha256 } = datei;
  try {
    return await fetchVerifiedObjectBytes({ bucket, key }, { sizeBytes, sha256 });
  } catch (error) {
    if (isMissingObject(error) || error instanceof StoredObjectError) return null;
    throw error;
  }
}

async function merkeZumLoeschenVor(kopie: PreparedBytesCommit): Promise<void> {
  const vorgemerkt = await compensateStorageCommit(
    { transaction: (_tenantId, fn) => prismaOwner.$transaction(fn), log },
    {
      tenantId: kopie.tenantId,
      source: 'worker.interne-ablage-zurueck',
      // Die Fassung ermittelt die Speicherbereinigung an Größe und Prüfsumme.
      commit: { ...kopie, storageVersionId: null },
      cause: new Error('Nach general zurückgelegt.'),
      geplant: true,
    },
  );
  if (vorgemerkt !== 'JOURNALED') throw new Error('Kopie nicht zum Löschen vorgemerkt.');
}

export interface InterneAblageZurueckErgebnis {
  zurueckgelegt: number;
  /** Lag schon in `general`. */
  vorhanden: number;
  /** Fehlt in beiden Buckets oder passt nicht zur Zeile. */
  fehlend: string[];
}

/** Wirft bei einem Ausfall von Datenbank oder Speicher; einzelne fehlende Dateien meldet es. */
export async function legeInterneDateienZurueck(): Promise<InterneAblageZurueckErgebnis> {
  const alt = getBucketForTier('NONE');
  const neu = getBucketForTier('NONE', 'STAFF_PRIVATE');
  const ergebnis: InterneAblageZurueckErgebnis = { zurueckgelegt: 0, vorhanden: 0, fehlend: [] };
  for (const datei of await ladeDateien(alt, neu)) {
    const { tenantId, storageKey, sizeBytes, journalId } = datei;
    const amAltenOrt = await lies(alt, datei);
    const kopie = await lies(neu, datei);
    if (!amAltenOrt && !kopie) {
      ergebnis.fehlend.push(storageKey);
      continue;
    }
    const ort = {
      tier: 'NONE',
      tenantId,
      targetKey: storageKey,
      sha256: Buffer.from(datei.sha256),
      sizeBytes,
      immutable: false,
      retentionUntil: null,
      detectedMime: null,
    } as const;
    if (amAltenOrt || !kopie) {
      ergebnis.vorhanden += 1;
    } else {
      if (journalId) {
        await prismaOwner.storageOrphan.update({
          where: { id: journalId },
          data: { storageVersionId: '', cleanedAt: null, cleanupClaimedAt: null, resolution: null },
        });
      }
      await commitPreparedBytes({ fileData: kopie, prepared: { ...ort, targetBucket: alt } });
      ergebnis.zurueckgelegt += 1;
    }
    if (kopie && !journalId) await merkeZumLoeschenVor({ ...ort, targetBucket: neu });
  }
  return ergebnis;
}
