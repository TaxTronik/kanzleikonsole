import { createHash, randomUUID } from 'node:crypto';
// Aus den Teilmodulen: Suiten ersetzen `@taxtronik/storage` und laden dabei diese Datei.
import { getBucketForTier } from '@taxtronik/storage/client';
import { gwgRetentionUntil, type PreparedBytesCommit } from '@taxtronik/storage/service';

/**
 * Upload-Absicht wie aus `prepareBytesCommitWithTier`, ohne Virenscanner. Ablageort und Frist
 * prüft die Datenbank; der Arbeitsspeicher der Postfach-Suiten vergibt andere.
 */
export function gwgUploadIntent(input: {
  fileData: Buffer;
  tenantId: string;
}): PreparedBytesCommit {
  const now = new Date();
  const month = now.toISOString().slice(0, 7).replace('-', '/');
  return {
    tier: 'GWG',
    tenantId: input.tenantId,
    targetBucket: getBucketForTier('GWG'),
    targetKey: `tenants/${input.tenantId}/gwg/${month}/${randomUUID()}.bin`,
    sha256: createHash('sha256').update(input.fileData).digest(),
    sizeBytes: BigInt(input.fileData.length),
    immutable: true,
    retentionUntil: gwgRetentionUntil(now),
    detectedMime: 'image/png',
  };
}
