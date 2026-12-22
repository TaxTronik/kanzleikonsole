// =============================================================================
// RFC-3161-HTTP-Adapter — echte Anbindung an eine TSA über HTTP.
//
// Codiert eine TimeStampReq mit SHA-256-Hash, sendet sie mit Content-Type
// `application/timestamp-query` zur TSA und speichert die rohe TimeStampResp.
//
// Die Response wird beim Persistieren und beim Chain-Verify vollständig gegen
// Payload/messageImprint, CMS-Signatur, Timestamping-EKU, ESS-Bindung und die
// konfigurierten Trust-Roots geprüft. Das rohe DER-Blob bleibt zusätzlich für
// eine unabhängige Prüfung (z. B. mit OpenSSL `ts -verify`) erhalten.
//
// ASN.1-DER-Encoding der TimeStampReq:
//   TimeStampReq ::= SEQUENCE {
//     version       INTEGER { v1(1) },
//     messageImprint MessageImprint,
//     certReq       BOOLEAN DEFAULT FALSE
//   }
//   MessageImprint ::= SEQUENCE {
//     hashAlgorithm AlgorithmIdentifier,   -- SHA-256: OID 2.16.840.1.101.3.4.2.1
//     hashedMessage OCTET STRING
//   }
// =============================================================================

import { createHash } from 'node:crypto';
import { safeFetch, type HttpTargetPolicy } from '@taxtronik/http-utils';
import type { TimestampPort, TimestampResult } from './timestamp';
import { verifyTimestampResponse, extractTsaMeta } from './rfc3161-verify';
import { DEFAULT_TSA_TRUSTED_ROOTS } from './globalsign-roots';
import { resolveTsaTrustedRoots } from './resolve-roots';

// K-10: typisierte Policy aus @taxtronik/http-utils statt eines Signatur-Casts.
const PUBLIC_TARGET: HttpTargetPolicy = { mode: 'public' };

// Eine RFC-3161-Antwort liegt üblicherweise im einstelligen KiB-Bereich. Der
// großzügige Cap verhindert, dass eine kompromittierte/fehlkonfigurierte TSA
// den Worker über eine unbegrenzte Response in den Speicher laufen lässt.
const MAX_TSA_RESPONSE_BYTES = 1024 * 1024;

// OID 2.16.840.1.101.3.4.2.1 (SHA-256) in DER
const SHA256_OID_DER = new Uint8Array([
  0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01,
]);
// NULL-Parameter
const ASN1_NULL = new Uint8Array([0x05, 0x00]);

function derLength(n: number): Uint8Array {
  if (n < 0x80) return new Uint8Array([n]);
  if (n < 0x100) return new Uint8Array([0x81, n]);
  if (n < 0x10000) return new Uint8Array([0x82, (n >> 8) & 0xff, n & 0xff]);
  throw new Error('TSR: Länge zu groß');
}

function derSequence(content: Uint8Array): Uint8Array {
  const len = derLength(content.length);
  const out = new Uint8Array(1 + len.length + content.length);
  out[0] = 0x30;
  out.set(len, 1);
  out.set(content, 1 + len.length);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function encodeTimeStampReq(sha256Hash: Uint8Array): Uint8Array {
  // AlgorithmIdentifier ::= SEQ { OID, NULL }
  const algId = derSequence(concat(SHA256_OID_DER, ASN1_NULL));
  // hashedMessage as OCTET STRING
  const hashOctet = concat(new Uint8Array([0x04]), derLength(sha256Hash.length), sha256Hash);
  // MessageImprint ::= SEQ { algId, hashedMessage }
  const messageImprint = derSequence(concat(algId, hashOctet));
  // version INTEGER (1)
  const versionInt = new Uint8Array([0x02, 0x01, 0x01]);
  // certReq BOOLEAN TRUE — Server liefert TSA-Cert mit Response
  const certReq = new Uint8Array([0x01, 0x01, 0xff]);
  return derSequence(concat(versionInt, messageImprint, certReq));
}

/**
 * Liest die PKIStatus-Zahl aus dem Anfang einer TimeStampResp.
 * 0 = granted, 1 = grantedWithMods, 2 = rejection, 3 = waiting, …
 * Gibt `-1` zurück, wenn der Header nicht geparst werden kann.
 */
function parsePkiStatus(tsp: Uint8Array): number {
  // TimeStampResp ::= SEQ { PKIStatusInfo, TimeStampToken OPT }
  // PKIStatusInfo ::= SEQ { status INTEGER, … }
  // Wir suchen die ersten zwei SEQUENCE-Tags und lesen das INTEGER danach.
  if (tsp.length < 6 || tsp[0] !== 0x30) return -1;
  // Skip outer SEQ-Header
  let pos = 1;
  const outerLen = tsp[pos]!;
  if (outerLen & 0x80) {
    const n = outerLen & 0x7f;
    pos += 1 + n;
  } else {
    pos += 1;
  }
  // PKIStatusInfo
  if (tsp[pos] !== 0x30) return -1;
  pos += 1;
  const innerLen = tsp[pos]!;
  if (innerLen & 0x80) {
    const n = innerLen & 0x7f;
    pos += 1 + n;
  } else {
    pos += 1;
  }
  // INTEGER
  if (tsp[pos] !== 0x02) return -1;
  pos += 1;
  const intLen = tsp[pos]!;
  pos += 1;
  if (intLen === 1) return tsp[pos]!;
  if (intLen === 2) return (tsp[pos]! << 8) | tsp[pos + 1]!;
  return -1;
}

async function readResponseBodyBounded(res: Response, maxBytes: number): Promise<Uint8Array> {
  const contentLength = res.headers.get('content-length');
  if (contentLength !== null) {
    const advertised = Number(contentLength);
    if (Number.isFinite(advertised) && advertised > maxBytes) {
      throw new Error(`TSA-Antwort überschreitet das Größenlimit von ${maxBytes} Bytes`);
    }
  }

  if (!res.body) return new Uint8Array();

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (value.byteLength > maxBytes - total) {
        await reader.cancel('TSA response size limit exceeded').catch(() => undefined);
        throw new Error(`TSA-Antwort überschreitet das Größenlimit von ${maxBytes} Bytes`);
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

const PKI_STATUS_LABELS: Record<number, string> = {
  0: 'granted',
  1: 'grantedWithMods',
  2: 'rejection',
  3: 'waiting',
  4: 'revocationWarning',
  5: 'revocationNotification',
};

/**
 * Standard-Factory für den TSA-Adapter: verdrahtet die aufgelösten Trust-Roots
 * (Default + optionale Operator-Roots aus `TSA_TRUSTED_ROOTS_FILE`). ALLE
 * App-/Worker-/CLI-Konstruktionsstellen sollten diese Factory nutzen, damit
 * eine hinterlegte Produktiv-TSA-Root überall greift (statt nur GlobalSign R6).
 */
export function createRfc3161Adapter(tsaUrl: string, timeoutMs?: number): Rfc3161HttpAdapter {
  return new Rfc3161HttpAdapter(tsaUrl, timeoutMs, resolveTsaTrustedRoots());
}

export class Rfc3161HttpAdapter implements TimestampPort {
  readonly mode = 'rfc3161' as const;

  constructor(
    private readonly tsaUrl: string,
    private readonly timeoutMs = 10_000,
    /** Out-of-band-Trust-Anchors für die Cert-Kette (Default: GlobalSign R6). */
    private readonly trustedRoots: readonly string[] = DEFAULT_TSA_TRUSTED_ROOTS,
  ) {}

  async timestamp(payload: Uint8Array): Promise<TimestampResult> {
    const hash = new Uint8Array(createHash('sha256').update(payload).digest());
    const tsr = encodeTimeStampReq(hash);

    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      // SSRF/DNS-Rebinding: NICHT rohes fetch — safeFetch löst die TSA-URL
      // einmal auf, prüft jede IP und pinnt die Connection auf die geprüfte
      // Adresse (undici-Agent). Damit kein zweites, ungeprüftes DNS-Lookup
      // beim eigentlichen Request (TOCTOU gegen interne Dienste, § 203).
      // safeFetch reicht binären Body durch; `signal` überschreibt den
      // safeFetch-Default-Timeout mit unserem TSA-Timeout.
      const res = await safeFetch(
        this.tsaUrl,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/timestamp-query',
            Accept: 'application/timestamp-reply',
          },
          body: tsr.buffer.slice(tsr.byteOffset, tsr.byteOffset + tsr.byteLength) as ArrayBuffer,
          signal: ctrl.signal,
        },
        PUBLIC_TARGET,
      );
      if (!res.ok) {
        throw new Error(`TSA HTTP ${res.status} ${res.statusText} @ ${this.tsaUrl}`);
      }
      // Der Timeout bleibt ausdrücklich bis zum vollständig gelesenen, begrenzten
      // Body aktiv. Nur die Header abzuwarten ließe Slow-Body-Angriffe unbegrenzt.
      const tsp = await readResponseBodyBounded(res, MAX_TSA_RESPONSE_BYTES);
      const status = parsePkiStatus(tsp);
      if (status !== 0 && status !== 1) {
        const label = PKI_STATUS_LABELS[status] ?? String(status);
        throw new Error(`TSA PKIStatus ${status} (${label}) @ ${this.tsaUrl}`);
      }
      // A3: echte TSA-Zeit (genTime) + Seriennummer aus dem TSTInfo lesen. Kein
      // Fallback auf die App-Uhr: Ein externes Token mit lokal erfundener Anzeige-
      // Zeit würde genau die Trust-Grenze verwischen, die RFC 3161 herstellen soll.
      const meta = extractTsaMeta(tsp);
      if (!meta) {
        throw new Error(`TSA-Antwort enthält keine auswertbare RFC-3161-genTime @ ${this.tsaUrl}`);
      }
      return {
        timestampedAt: meta.genTime.toISOString(),
        tsaRequestBlob: tsr,
        tsaResponseBlob: tsp,
        tsaSerial: meta.serialHex,
      };
    } finally {
      // Release unread error/oversized responses as well as the pinned agent.
      // Clearing the timer alone leaves those streams without a cancellation.
      ctrl.abort();
      clearTimeout(to);
    }
  }

  async verify(payload: Uint8Array, response: Uint8Array | null): Promise<boolean> {
    if (!response) return false;
    // Kryptografische Verifikation (Review A3): messageImprint == sha256(payload),
    // CMS-Signatur, Cert-Kette bis zum hinterlegten Trust-Anchor (Default: GlobalSign
    // R6) AS-OF genTime, EKU timeStamping. Das rohe Blob bleibt zusätzlich extern
    // prüfbar (openssl ts -verify). Revocation (OCSP/CRL) ist noch nicht abgedeckt.
    const r = await verifyTimestampResponse(payload, response, this.trustedRoots);
    // Ohne Kette zu einem ausdrücklich konfigurierten Trust-Anchor ist der
    // Unterzeichner nicht authentisiert. cryptoOk bleibt reine Diagnose im
    // Parser und darf den produktiven Beweis daher nicht erfolgreich machen.
    return r.valid;
  }

  async verifyDetailed(
    payload: Uint8Array,
    response: Uint8Array | null,
  ): Promise<{ ok: boolean; trustAnchored: boolean; genTime?: Date }> {
    if (!response) return { ok: false, trustAnchored: false };
    const r = await verifyTimestampResponse(payload, response, this.trustedRoots);
    return { ok: r.valid, trustAnchored: r.valid, ...(r.valid ? { genTime: r.genTime } : {}) };
  }
}
