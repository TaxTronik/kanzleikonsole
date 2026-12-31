// =============================================================================
// Eingang: Uploads aus dem Portal, bis der Worker sie geprüft und abgelegt hat.
//
// Fachkatalog: DOC-UPLOAD-JOURNAL-001, DOC-OBJECT-LOCK-001, DOC-VERSION-IMMUTABILITY-001
//
// Der Zugang des Portals darf in diesen Bucket nur schreiben und aus den übrigen nur lesen. Es
// legt eine Datei unter dem Schlüssel ab, den sie am Ziel haben wird, und trägt sie danach als
// PENDING in die Datenbank ein. Der Worker (upload-abschluss) prüft sie, schreibt sie mit
// Frist an ihr Ziel und entfernt sie hier, nach einer Stunde auch eine Datei ohne Zeile.
//
// Was im Eingang liegt, ist ungeprüft: Schlüssel, Fassungen und Inhalt bestimmt, wer den Zugang
// des Portals hat. Gelesen wird nur, was zu Größe und SHA-256 der Zeile passt.
// =============================================================================

import { ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { EINGANG_BUCKET, s3 } from './client';
import { StoredObjectError } from './errors';
import {
  assertPreparedBytes,
  deleteObject,
  fetchVerifiedObjectBytes,
  listObjectVersionPages,
  mitInhaltshash,
  type PreparedBytesCommit,
} from './service';

function schonVorhanden(error: unknown): boolean {
  const { name, $metadata } = error as {
    name?: string;
    $metadata?: { httpStatusCode?: number };
  };
  return name === 'PreconditionFailed' || $metadata?.httpStatusCode === 412;
}

/** Legt vorbereitete Bytes im Eingang ab; am Ziel steht danach noch nichts. */
export async function legeInEingang(input: {
  fileData: Buffer;
  prepared: PreparedBytesCommit;
}): Promise<void> {
  const { fileData, prepared } = input;
  const inhaltshash = await assertPreparedBytes(fileData, prepared);
  if (!prepared.targetKey.startsWith(`tenants/${prepared.tenantId}/`)) {
    throw new Error('PREPARED_UPLOAD_MISMATCH: Zielschlüssel passt nicht zum Mandanten.');
  }
  try {
    await s3.send(
      mitInhaltshash(
        new PutObjectCommand({
          Bucket: EINGANG_BUCKET,
          Key: prepared.targetKey,
          Body: fileData,
          ContentLength: fileData.length,
          IfNoneMatch: '*',
        }),
        inhaltshash,
      ),
    );
  } catch (error) {
    // Der Schlüssel ist neu und zufällig: Liegt dort schon etwas, kam die Antwort auf den ersten
    // Versuch des SDK nicht an. Nachsehen darf der Zugang nicht, den Inhalt prüft der Worker.
    if (!schonVorhanden(error)) throw error;
  }
}

/** Der Ablauf schreibt genau eine Fassung; weitere stammen aus einem übernommenen Portal. */
const MAX_GELESEN = 5;

/** Die Bytes mit dieser Größe und Prüfsumme; `fehlt`: nichts da, `abweichend`: nur anderes. */
export async function liesAusEingang(erwartet: {
  key: string;
  sizeBytes: bigint;
  sha256: Uint8Array;
}): Promise<Buffer | 'fehlt' | 'abweichend'> {
  let gefunden = false;
  let gelesen = 0;
  for await (const page of listObjectVersionPages(EINGANG_BUCKET, erwartet.key)) {
    const fassungen = (page.Versions ?? []).filter((version) => version.Key === erwartet.key);
    // Der genaue Schlüssel steht vor allen, die nur mit ihm beginnen.
    if (fassungen.length === 0) break;
    gefunden = true;
    for (const version of fassungen) {
      if (!version.VersionId || BigInt(version.Size ?? -1) !== erwartet.sizeBytes) continue;
      if (++gelesen > MAX_GELESEN) return 'abweichend';
      try {
        return await fetchVerifiedObjectBytes(
          { bucket: EINGANG_BUCKET, key: erwartet.key, versionId: version.VersionId },
          erwartet,
        );
      } catch (error) {
        if (!(error instanceof StoredObjectError && error.integrityViolation)) throw error;
      }
    }
  }
  return gefunden ? 'abweichend' : 'fehlt';
}

export async function loescheAusEingang(key: string): Promise<void> {
  await deleteObject(EINGANG_BUCKET, key);
}

export interface EingangObjekt {
  key: string;
  /** Zeitpunkt der jüngsten Fassung. */
  geaendertAm: Date;
}

/**
 * Alle Schlüssel im Eingang, seitenweise. Nur diese Liste gibt es kodiert: In der Liste der
 * Fassungen ersetzt SeaweedFS Steuerzeichen, und unter dem genannten Schlüssel läge nichts.
 */
export async function* eingangSchluessel(): AsyncGenerator<EingangObjekt[]> {
  let ContinuationToken: string | undefined;
  do {
    const page = await s3.send(
      new ListObjectsV2Command({ Bucket: EINGANG_BUCKET, EncodingType: 'url', ContinuationToken }),
    );
    yield (page.Contents ?? []).flatMap(({ Key, LastModified }) =>
      Key
        ? [
            {
              key: decodeURIComponent(Key.replaceAll('+', ' ')),
              geaendertAm: LastModified ?? new Date(),
            },
          ]
        : [],
    );
    ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (ContinuationToken);
}
