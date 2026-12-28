// Fachkatalog: AUDIT-HASH-CHAIN-001, AUDIT-ARCHIVE-001
//
// Feste Vektoren des Hash-Formats. Dieselbe Datei rechnet
// scripts/tests/test_pruefkette_format.py ohne Code dieses Pakets nach. Weicht
// ein Vektor ab, hat sich das Format geändert: Dann sind alle gespeicherten
// Hashes nicht mehr nachrechenbar. Vektoren deshalb nur ergänzen, nie anpassen.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseArchive, serializeArchive, verifyArchiveChain } from '../archive';
import { canonicalJson } from '../canonical-json';
import { eventHash } from '../chain';
import { genesisCursor } from '../index';
import vektoren from './fixtures/pruefkette-format.json';

describe('AUDIT-HASH-CHAIN-001: Format der Prüfkette', () => {
  it.each(vektoren.kanonisch)('kanonisiert: $name', ({ eingabe, ausgabe }) => {
    expect(canonicalJson(eingabe)).toBe(ausgabe);
  });

  it('beginnt die Kette mit dem Startwert der Kanzlei', () => {
    const { tenantId, sha256 } = vektoren.startwert;
    expect(genesisCursor(tenantId).auditHash.toString('hex')).toBe(sha256);
  });

  it.each(vektoren.ereignisse)('hasht das Ereignis: $name', ({ vorgaenger, ereignis, sha256 }) => {
    expect(eventHash(Buffer.from(vorgaenger, 'hex'), ereignis).toString('hex')).toBe(sha256);
  });
});

describe('AUDIT-ARCHIVE-001: Format eines Archivsegments', () => {
  it('schreibt und prüft das Segment der Vektoren bytegleich', () => {
    const { zeilen, dateiSha256, ersterVorgaenger, letzterHash } = vektoren.archiv;
    const ndjson = Buffer.from(zeilen.join('\n') + '\n', 'utf8');
    const rows = parseArchive(ndjson);
    expect(createHash('sha256').update(ndjson).digest('hex')).toBe(dateiSha256);
    expect(serializeArchive(rows).ndjson.equals(ndjson)).toBe(true);
    expect(
      verifyArchiveChain(rows, {
        firstPrevHash: Buffer.from(ersterVorgaenger, 'hex'),
        lastThisHash: Buffer.from(letzterHash, 'hex'),
      }),
    ).toEqual({ ok: true });
  });
});
