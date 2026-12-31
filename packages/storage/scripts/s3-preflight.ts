// Kurzprüfung vor einer Sicherung (scripts/ops/backup.sh, s3_preflight): Nimmt
// der Object-Store die Betriebs-Zugangsdaten an, und gibt es den Backup-Bucket?
// Exit 3: ein Neuladen der SeaweedFS-Konfiguration kann helfen (Zugangsdaten
// abgelehnt oder Bucket fehlt). Exit 1: jeder andere Fehler.
import { ListBucketsCommand, S3Client } from '@aws-sdk/client-s3';

const RELOADABLE = ['InvalidAccessKeyId', 'SignatureDoesNotMatch', 'AccessDenied', 'NoSuchBucket'];

const client = new S3Client({
  endpoint: process.env['S3_ENDPOINT'],
  region: process.env['S3_REGION'] || 'us-east-1',
  credentials: {
    accessKeyId: process.env['S3_ACCESS_KEY'] ?? '',
    secretAccessKey: process.env['S3_SECRET_KEY'] ?? '',
  },
  forcePathStyle: true,
  // Das SDK wartet von sich aus unbegrenzt; ein hängender Object-Store gilt als
  // nicht erreichbar.
  requestHandler: { connectionTimeout: 5_000, socketTimeout: 10_000 },
});

try {
  const { Buckets = [] } = await client.send(new ListBucketsCommand({}));
  const wanted = process.env['S3_BUCKET_BACKUPS'] || 'backups';
  if (!Buckets.some((bucket) => bucket.Name === wanted)) {
    throw Object.assign(new Error(`Backup-Bucket '${wanted}' fehlt`), { name: 'NoSuchBucket' });
  }
} catch (error) {
  const e = error as Error & { code?: string };
  console.error(`[s3-preflight] ${e.name}: ${e.message || (e.code ?? 'ohne Meldung')}`);
  process.exit(RELOADABLE.includes(e.name) ? 3 : 1);
}
