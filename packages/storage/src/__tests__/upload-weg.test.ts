// DOC-UPLOAD-JOURNAL-001, DOC-VERSION-IMMUTABILITY-001: Der Virenscanner bekommt genau die Bytes
// der Datei, und Journal, Signatur und Ergebnis tragen denselben SHA-256.
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { S3Client } from '@aws-sdk/client-s3';
import { afterEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  port: 0,
  anfragen: [] as Array<{ method: string; headers: Record<string, string>; body: unknown }>,
}));

vi.mock('../config', () => ({
  storageConfig: () => ({ CLAMAV_HOST: '127.0.0.1', CLAMAV_PORT: h.port }),
}));
vi.mock('../client', () => ({
  s3: new S3Client({
    region: 'eu-central-1',
    endpoint: 'http://seaweedfs:8333',
    forcePathStyle: true,
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    maxAttempts: 1,
    requestHandler: {
      handle: async (anfrage: (typeof h.anfragen)[number]) => {
        h.anfragen.push(anfrage);
        const headers = { 'x-amz-version-id': 'v-1' };
        return { response: { statusCode: 200, headers, body: Readable.from([]) } };
      },
    },
  }),
  getBucketForTier: () => 'gobd',
}));

import { commitPreparedBytes, prepareBytesCommitWithTier } from '../service';

const MB = 1024 * 1024;
let scanner = createServer();

/** Liest `zINSTREAM\0`, die Stücke mit ihrer Länge und das Stück der Länge null am Ende. */
async function starteScanner(): Promise<Buffer[]> {
  const dateien: Buffer[] = [];
  scanner = createServer((socket) => {
    let strom = Buffer.alloc(0);
    socket.on('data', (stueck: Buffer) => {
      strom = Buffer.concat([strom, stueck]);
      const inhalt: Buffer[] = [];
      for (let ab = 10; strom.length >= ab + 4;) {
        const laenge = strom.readUInt32BE(ab);
        if (laenge === 0) {
          dateien.push(Buffer.concat(inhalt));
          socket.end('stream: OK\0');
          return;
        }
        inhalt.push(strom.subarray(ab + 4, ab + 4 + laenge));
        ab += 4 + laenge;
      }
    });
  });
  scanner.listen(0, '127.0.0.1');
  await once(scanner, 'listening');
  h.port = (scanner.address() as AddressInfo).port;
  return dateien;
}

afterEach(() => {
  scanner.close();
  h.anfragen.length = 0;
});

it.each([1, 64 * 1024, 64 * 1024 + 1, 3 * MB])(
  'prüft und speichert %i Bytes unverändert',
  async (laenge) => {
    const geprueft = await starteScanner();
    const fileData = randomBytes(laenge);
    const hash = createHash('sha256').update(fileData).digest('hex');

    const prepared = await prepareBytesCommitWithTier({
      fileData,
      tier: 'GOBD',
      tenantId: '00000000-0000-4000-8000-000000000001',
    });
    expect(geprueft.map((datei) => datei.equals(fileData))).toEqual([true]);
    expect(prepared.sha256.toString('hex')).toBe(hash);

    const ergebnis = await commitPreparedBytes({ fileData, prepared });
    expect(ergebnis.sha256.toString('hex')).toBe(hash);
    const [put] = h.anfragen;
    expect(put!.method).toBe('PUT');
    expect(put!.headers['x-amz-content-sha256']).toBe(hash);
    expect(put!.headers.authorization).toContain('x-amz-content-sha256');
  },
);

it('speichert nichts, wenn sich der Inhalt nach der Prüfung geändert hat', async () => {
  await starteScanner();
  const fileData = randomBytes(MB);
  const prepared = await prepareBytesCommitWithTier({
    fileData,
    tier: 'GOBD',
    tenantId: '00000000-0000-4000-8000-000000000001',
  });
  fileData[0]! ^= 1;
  await expect(commitPreparedBytes({ fileData, prepared })).rejects.toThrow(
    'PREPARED_UPLOAD_MISMATCH',
  );
  expect(h.anfragen).toEqual([]);
});
