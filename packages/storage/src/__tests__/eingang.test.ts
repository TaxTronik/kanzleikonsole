// Fachkatalog: DOC-UPLOAD-JOURNAL-001, DOC-VERSION-IMMUTABILITY-001
//
// Eingang des Portals: Was dort liegt, bestimmt, wer den Zugang des Portals hat. Gelesen wird
// nur, was zu Größe und Prüfsumme der Zeile passt; gelöscht wird jede Fassung.
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectVersionsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('../client', async (original) => ({
  ...(await original<typeof import('../client')>()),
  s3: { send: h.send },
}));

import { eingangSchluessel, legeInEingang, liesAusEingang, loescheAusEingang } from '../eingang';
import type { PreparedBytesCommit } from '../service';

interface Fassung {
  Key: string;
  VersionId: string;
  bytes: Buffer;
}
let fassungen: Fassung[] = [];
const gelesen: string[] = [];

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest();
const KEY = 'tenants/t1/gobd/2026/12/beleg.bin';
const datei = Buffer.from('%PDF-1.7 Beleg');
const erwartet = { key: KEY, sizeBytes: BigInt(datei.length), sha256: sha256(datei) };
const vorbereitet = {
  tenantId: 't1',
  tier: 'GOBD',
  targetBucket: 'gobd',
  targetKey: KEY,
  sha256: sha256(datei),
  sizeBytes: BigInt(datei.length),
} as PreparedBytesCommit;

beforeEach(() => {
  fassungen = [];
  gelesen.length = 0;
  h.send.mockReset().mockImplementation(async (command: unknown) => {
    if (command instanceof ListObjectVersionsCommand) {
      return {
        Versions: fassungen
          .filter(({ Key }) => Key.startsWith(command.input.Prefix ?? ''))
          .map(({ Key, VersionId, bytes }) => ({
            Key,
            VersionId,
            Size: bytes.length,
            LastModified: new Date('2026-12-01T00:00:00Z'),
          })),
        DeleteMarkers: fassungen.length > 0 ? [{ Key: KEY, VersionId: 'marke' }] : [],
      };
    }
    if (command instanceof GetObjectCommand) {
      const { Key, VersionId } = command.input;
      gelesen.push(VersionId ?? '');
      const { bytes } = fassungen.find((f) => f.Key === Key && f.VersionId === VersionId)!;
      return { Body: Readable.from([bytes]), ContentLength: bytes.length };
    }
    if (command instanceof DeleteObjectCommand) {
      fassungen = fassungen.filter(
        (f) => f.Key !== command.input.Key || f.VersionId !== command.input.VersionId,
      );
    }
    return {};
  });
});

describe('ablegen', () => {
  it('schreibt unter dem Zielschlüssel in den Eingang, ohne Frist und ohne zu überschreiben', async () => {
    await legeInEingang({ fileData: datei, prepared: vorbereitet });
    const [[put]] = h.send.mock.calls as [[PutObjectCommand]];
    expect(put).toBeInstanceOf(PutObjectCommand);
    expect(put.input).toEqual({
      Bucket: 'eingang',
      Key: KEY,
      Body: datei,
      ContentLength: datei.length,
      IfNoneMatch: '*',
    });
  });

  it('nimmt die Wiederholung eines gelungenen Schreibens hin, andere Fehler nicht', async () => {
    h.send.mockRejectedValueOnce(
      Object.assign(new Error('besteht'), { name: 'PreconditionFailed' }),
    );
    await legeInEingang({ fileData: datei, prepared: vorbereitet });
    h.send.mockRejectedValueOnce(new Error('AccessDenied'));
    await expect(legeInEingang({ fileData: datei, prepared: vorbereitet })).rejects.toThrow(
      'AccessDenied',
    );
  });

  it('weist geänderte Bytes und einen Schlüssel außerhalb der Kanzlei ab', async () => {
    await expect(
      legeInEingang({ fileData: Buffer.from('%PDF-1.7 beleg'), prepared: vorbereitet }),
    ).rejects.toThrow('PREPARED_UPLOAD_MISMATCH');
    await expect(
      legeInEingang({ fileData: datei, prepared: { ...vorbereitet, tenantId: 't2' } }),
    ).rejects.toThrow('PREPARED_UPLOAD_MISMATCH');
    expect(h.send).not.toHaveBeenCalled();
  });
});

describe('lesen', () => {
  it('meldet einen Schlüssel ohne Datei, auch neben einem längeren', async () => {
    fassungen = [{ Key: `${KEY}2`, VersionId: 'v1', bytes: datei }];
    expect(await liesAusEingang(erwartet)).toBe('fehlt');
  });

  it('nimmt genau die Fassung, die zur Zeile passt', async () => {
    fassungen = [
      { Key: KEY, VersionId: 'v3', bytes: Buffer.from('untergeschoben') },
      { Key: KEY, VersionId: 'v2', bytes: Buffer.from('%PDF-1.7 Bclcg') },
      { Key: KEY, VersionId: 'v1', bytes: datei },
    ];
    expect(await liesAusEingang(erwartet)).toEqual(datei);
    expect(gelesen).toEqual(['v3', 'v2', 'v1']);
  });

  it('meldet abweichenden Inhalt und liest nicht beliebig viele Fassungen', async () => {
    fassungen = Array.from({ length: 50 }, (_, i) => ({
      Key: KEY,
      VersionId: `v${i}`,
      bytes: Buffer.from('%PDF-1.7 Bclcg'),
    }));
    expect(await liesAusEingang(erwartet)).toBe('abweichend');
    expect(gelesen).toHaveLength(5);
  });
});

describe('aufräumen', () => {
  it('löscht jede Fassung und Löschmarke des Schlüssels, keine andere Datei', async () => {
    const andere = { Key: `${KEY}2`, VersionId: 'v1', bytes: datei };
    fassungen = [
      { Key: KEY, VersionId: 'v1', bytes: datei },
      { Key: KEY, VersionId: 'v2', bytes: datei },
      andere,
    ];
    await loescheAusEingang(KEY);
    expect(fassungen).toEqual([andere]);
    expect(
      h.send.mock.calls
        .map(([command]) => command as unknown)
        .filter((command) => command instanceof DeleteObjectCommand)
        .map((command) => command.input.VersionId),
    ).toEqual(['v1', 'v2', 'marke']);
  });

  it('löscht auch einen Schlüssel, dessen Steuerzeichen die Liste ersetzt', async () => {
    const key = 'tenants/t1/\u0001.bin';
    h.send.mockResolvedValueOnce({
      Versions: [
        { Key: 'tenants/t1/\ufffd.bin', VersionId: 'v1' },
        { Key: 'tenants/t1/\ufffd.bin2', VersionId: 'andere' },
      ],
    });
    await loescheAusEingang(key);
    const geloescht = h.send.mock.calls.slice(1).map(([command]) => command as DeleteObjectCommand);
    expect(geloescht.map(({ input }) => input)).toEqual([
      { Bucket: 'eingang', Key: key, VersionId: 'v1' },
    ]);
  });

  it('nennt die genauen Schlüssel aller Seiten', async () => {
    const LastModified = new Date('2026-12-01T00:00:00Z');
    h.send
      .mockResolvedValueOnce({
        Contents: [{ Key: 'tenants/t1/%01+%2B%2541.bin', LastModified }],
        IsTruncated: true,
        NextContinuationToken: 'weiter',
      })
      .mockResolvedValueOnce({ Contents: [{ Key: KEY, LastModified }], IsTruncated: false });
    const seiten = [];
    for await (const seite of eingangSchluessel()) seiten.push(seite);
    expect(seiten).toEqual([
      [{ key: 'tenants/t1/\u0001 +%41.bin', geaendertAm: LastModified }],
      [{ key: KEY, geaendertAm: LastModified }],
    ]);
    const anfragen = h.send.mock.calls.map(([command]) => command as ListObjectsV2Command);
    expect(anfragen.map(({ input }) => input)).toEqual([
      { Bucket: 'eingang', EncodingType: 'url', ContinuationToken: undefined },
      { Bucket: 'eingang', EncodingType: 'url', ContinuationToken: 'weiter' },
    ]);
  });
});
