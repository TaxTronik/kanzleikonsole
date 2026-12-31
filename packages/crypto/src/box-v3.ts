// =============================================================================
// Verfahren v3 der Secret-Box für einen übergebenen Schlüssel
//
// Format, AAD und Ablauf stehen in index.ts. Hier fehlt nur die Schlüsselwahl: Das Modul liest
// keine Umgebung, damit auch ein Prozess ohne SECRET_BOX_KEY eigene Werte verschlüsseln kann.
// =============================================================================

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { canonicalSecretContext, type SecretContext } from './secret-slots';

const IV_LEN = 12; // GCM standard
const TAG_LEN = 16; // GCM Auth-Tag: volle 128 Bit — kürzere Tags werden abgelehnt (N-1)
const ALGO = 'aes-256-gcm';
const KEY_ID_BYTES = 8;
export const BOX_KEY_ID_PATTERN = /^[0-9a-f]{16}$/;
// Eigener Salt; Schlüssel und Key-ID sind getrennte HKDF-Ausgaben.
const SALT = Buffer.from('taxtronik-secret-box-v3-salt', 'utf8');
const KEY_INFO = Buffer.from('taxtronik-secret-box-v3', 'utf8');
const KEY_ID_INFO = Buffer.from('taxtronik-secret-box-v3-key-id', 'utf8');
const AAD_LABEL = 'taxtronik-secret-box-v3';

const deriveKey = (ikm: string): Buffer => Buffer.from(hkdfSync('sha256', ikm, SALT, KEY_INFO, 32));

/** Öffentlicher Name eines Schlüssels; verrät nichts über ihn. */
export const boxKeyId = (ikm: string): string =>
  Buffer.from(hkdfSync('sha256', ikm, SALT, KEY_ID_INFO, KEY_ID_BYTES)).toString('hex');

const boxAad = (keyId: string, context: SecretContext): Buffer =>
  Buffer.from(`${AAD_LABEL}|${keyId}|${canonicalSecretContext(context)}`, 'utf8');

export interface GcmParts {
  iv: Buffer;
  tag: Buffer;
  ct: Buffer;
}

/** Die drei letzten Felder jeder Version: `<iv>:<tag>:<ct>`. */
export function parseGcmParts(fields: readonly string[]): GcmParts {
  if (fields.length !== 3) throw new Error('Ungültiger Secret-Blob.');
  const [iv, tag, ct] = fields.map((field) => Buffer.from(field, 'base64')) as [
    Buffer,
    Buffer,
    Buffer,
  ];
  // N-1: Länge von IV und Auth-Tag hart validieren, BEVOR sie an OpenSSL
  // gehen. Node akzeptiert bei AES-256-GCM sonst verkürzte Auth-Tags (ab
  // 4 Byte) via setAuthTag — das senkt die Forgery-Hürde drastisch. Wir
  // verlangen exakt das Format, das sealBox schreibt: IV 12 B, Tag 16 B.
  if (iv.length !== IV_LEN || tag.length !== TAG_LEN) {
    throw new Error('Ungültiges Krypto-Blob-Format: IV/Tag-Länge');
  }
  return { iv, tag, ct };
}

export function openGcm(key: Buffer, parts: GcmParts, aad?: Buffer): string {
  const decipher = createDecipheriv(ALGO, key, parts.iv);
  if (aad) decipher.setAAD(aad);
  decipher.setAuthTag(parts.tag);
  return Buffer.concat([decipher.update(parts.ct), decipher.final()]).toString('utf8');
}

/** Verschlüsselt für genau einen Ablageort: `v3:<key-id>:<iv>:<tag>:<ct>`. */
export function sealBox(ikm: string, plain: string, context: SecretContext): string {
  const keyId = boxKeyId(ikm);
  const aad = boxAad(keyId, context);
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, deriveKey(ikm), iv);
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [
    'v3',
    keyId,
    ...[iv, cipher.getAuthTag(), ct].map((part) => part.toString('base64')),
  ].join(':');
}

/** Wirft bei fremdem Schlüssel, fremdem Kontext und jeder Änderung am Wert. */
export function openBox(ikm: string, blob: string, context: SecretContext): string {
  const keyId = boxKeyId(ikm);
  const [version, blobKeyId, ...fields] = blob.split(':');
  if (version !== 'v3' || blobKeyId !== keyId) {
    throw new Error('Secret-Blob passt nicht zum Schlüssel.');
  }
  return openGcm(deriveKey(ikm), parseGcmParts(fields), boxAad(keyId, context));
}
