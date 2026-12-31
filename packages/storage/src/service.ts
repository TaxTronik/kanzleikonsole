import {
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
  ListObjectVersionsCommand,
  type PutObjectCommandOutput,
} from '@aws-sdk/client-s3';
import { retentionAfterBerlinYear } from '@taxtronik/config/retention-calendar';
import { createHash } from 'node:crypto';
import { createConnection } from 'node:net';
import { Readable } from 'node:stream';
import { Ausfall } from './ausfall';
import { pingClamAv } from './clamav-ping';
import { getGeduldigerS3Client, s3, getBucketForTier, type ProtectionTier } from './client';
import { ignoreReceiverPauses } from './s3-timeouts';
import { storageConfig } from './config';
import { StoredObjectError, UploadRejectedError } from './errors';
import { sha256 } from './sha256';

export {
  StoredObjectError,
  UploadRejectedError,
  type StoredObjectErrorReason,
  type UploadRejectionReason,
} from './errors';

/**
 * § 147 AO Aufbewahrungsfristen: „Die Aufbewahrungsfrist beginnt mit dem
 * Schluss des Kalenderjahres, in dem die letzte Eintragung gemacht worden
 * ist, ..."
 *
 * Konkret: Beleg vom 2026-03-15 → Frist beginnt 2026-12-31 → Ende 2036-12-31
 * (10 vollständige Jahre nach Jahresende). Object-Lock-Retain-Until setzen wir
 * etwas großzügiger auf den Folge-Stichtag 2037-01-01, damit auch späte
 * Abruf-/Auskunfts-Anfragen abgedeckt sind.
 *
 * Vorher: hartcodiert `10 * 365.25 * 24 * 60 * 60 * 1000` — landete bei
 * Belegen vom Jahresanfang knapp 9.5 Kalenderjahre nach Erstellung, also
 * potenziell VOR Ende der gesetzlichen Frist.
 */
export function gobdRetentionUntil(now: Date = new Date()): Date {
  return retentionAfterBerlinYear(now, 10);
}

/**
 * BEG IV (Viertes Bürokratieentlastungsgesetz, seit 01.01.2025): die
 * Aufbewahrungsfrist für BUCHUNGSBELEGE (§ 147 Abs. 3 AO n.F.) und RECHNUNGEN
 * (§ 14b Abs. 1 UStG n.F.) wurde von 10 auf 8 Jahre verkürzt. Bücher,
 * Abschlüsse und die übrigen buchungsrelevanten Unterlagen bleiben bei 10.
 * Object-Lock ist COMPLIANCE (irreversibel) → eine pauschale 10-Jahres-Frist
 * für Rechnungen wäre Über-Aufbewahrung personenbezogener Daten ohne
 * Rechtsgrundlage (Art. 5 Abs. 1 lit. e DSGVO).
 */
const GOBD_RETENTION_YEARS_BY_CLASSIFICATION: Record<string, number> = {
  GOBD_INVOICE: 8, // Rechnung/Buchungsbeleg — BEG IV
  // Handels-/Geschäftsbriefe und sonstige steuerrelevante Unterlagen fallen
  // nach § 147 Abs. 3 AO grundsätzlich in die Sechsjahresgruppe. Längere
  // Spezialfälle werden als eigener Dateityp mit 8/10 Jahren modelliert.
  GOBD_CONTRACT: 6,
  GOBD_TAX: 10,
};

export function gobdRetentionYears(classification?: string): number {
  if (classification && Object.hasOwn(GOBD_RETENTION_YEARS_BY_CLASSIFICATION, classification)) {
    return GOBD_RETENTION_YEARS_BY_CLASSIFICATION[classification]!;
  }
  return 10;
}

/** Wie gobdRetentionUntil, aber belegart-abhängig (8 J. für Rechnungen). */
export function gobdRetentionUntilFor(classification?: string, now: Date = new Date()): Date {
  return retentionAfterBerlinYear(now, gobdRetentionYears(classification));
}

/** Friststichtag für einen fachlich klassifizierten 6-/8-/10-Jahres-Typ. */
export function retentionUntilForYears(years: number, now: Date = new Date()): Date {
  if (![5, 6, 8, 10].includes(years)) {
    throw new Error('INVALID_RETENTION_YEARS: Erlaubt sind 5, 6, 8 oder 10 Jahre.');
  }
  return retentionAfterBerlinYear(now, years);
}

/**
 * § 8 Abs. 4 GwG schreibt grundsätzlich 5 Jahre Aufbewahrung vor; andere
 * gesetzliche Vorschriften können länger verpflichten, spätestens nach zehn
 * Jahren sind die Aufzeichnungen zu vernichten. Der fachliche Fristbeginn
 * hängt insbesondere vom Ende der Geschäftsbeziehung ab und wird deshalb von
 * der GwG-Retention-Queue geführt — dieser technische Lock ab Upload ist nur
 * eine zusätzliche Mindestbarriere, nicht die Löschentscheidung.
 *
 * Der technische Upload-Lock schützt fünf volle Jahre ab dem Ende des deutschen
 * Uploadjahres. Das wirksame Ende der Geschäftsbeziehung prüft der Vernichtungspfad.
 *
 * Object-Lock-Modus je Stufe (siehe lockModeForTier): GwG-Belege werden im
 * Modus GOVERNANCE geschrieben, GOBD in COMPLIANCE. GOVERNANCE erlaubt die
 * kontrollierte Löschung zum von der Retention-Queue ermittelten tatsächlichen
 * Fristende; COMPLIANCE könnte einen falsch zu spät gesetzten technischen Lock
 * selbst nach Eintritt der gesetzlichen Vernichtungspflicht nicht korrigieren.
 * NOCH OFFEN (Ops): die eigentliche Frühlöschung nach Beziehungsende ist ein
 * Lifecycle-Schritt (Löschen MIT BypassGovernanceRetention); zudem SeaweedFS'
 * Object-Lock-Emulation gegen reales S3-GOVERNANCE-Verhalten prüfen.
 */
export function gwgRetentionUntil(now: Date = new Date()): Date {
  return retentionAfterBerlinYear(now, 5);
}

export function retentionForTier(tier: ProtectionTier, now: Date = new Date()): Date | null {
  if (tier === 'GOBD') return gobdRetentionUntil(now);
  if (tier === 'GWG') return gwgRetentionUntil(now);
  return null;
}

/**
 * Object-Lock-Modus je Schutzstufe (Review F2):
 *  - GWG  → GOVERNANCE: kontrollierte Löschung zum fachlich ermittelten
 *    Fristende bleibt möglich; ohne Bypass-Recht unveränderbar.
 *  - GOBD → COMPLIANCE: echte, von niemandem aufhebbare Unveränderbarkeit für
 *    die klassifizierte 6-/8-/10-Jahresfrist (§ 147 AO/§ 14b UStG).
 */
export function lockModeForTier(tier: ProtectionTier): 'GOVERNANCE' | 'COMPLIANCE' {
  return tier === 'GWG' ? 'GOVERNANCE' : 'COMPLIANCE';
}

// ---------------------------------------------------------------------------
// Typen
// ---------------------------------------------------------------------------

export interface CommitDocumentResult {
  targetBucket: string;
  targetKey: string;
  storageVersionId: string | null;
  sha256: Buffer;
  sizeBytes: bigint;
  immutable: boolean;
  retentionUntil: Date | null;
  /**
   * M-2: tatsächlich detektierte MIME aus den Magic-Bytes (oder null wenn
   * Format nicht erkannt). Routes sollten den detektierten Wert dem vom
   * Client gemeldeten vorziehen — sonst kann jemand text/html als
   * image/jpeg deklarieren und Browser-Sniffing missbrauchen.
   */
  detectedMime: string | null;
}

/**
 * Vollstaendig gescannte und gehashte Upload-Absicht mit festem Zielschluessel.
 * Aufrufer koennen diese Metadaten vor dem Object-Store-Write dauerhaft als
 * PENDING persistieren. Damit bleibt ein geschuetztes Objekt selbst dann
 * auffindbar, wenn der Prozess nach dem S3-Commit abbricht.
 */
export type PreparedBytesCommit = Omit<CommitDocumentResult, 'storageVersionId'> & {
  tier: ProtectionTier;
  tenantId: string;
};

export type ScanResult = 'CLEAN' | 'INFECTED' | 'ERROR';

// Upload-Cap. Begrenzt sowohl Buffer-in-Memory (OOM-Schutz beim ClamAV-Scan)
// als auch Storage-/Bandbreitenmissbrauch. Die App puffert Multipart und Datei
// derzeit noch im Prozess; 25 MiB begrenzen deshalb den OOM-Radius. Größere
// Pakete gehören in einen künftig streamingfähigen Import-Job, nicht in den
// synchronen Browser-Upload.
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

// M-2: Magic-Number-Validierung. Verhindert, dass jemand image/jpeg deklariert,
// aber tatsächlich HTML hochlädt — moderne Browser sniffen unter Umständen
// trotz Content-Type-Header und würden das als HTML rendern. Magic-Numbers
// sind die ersten Bytes typischer Dateiformate.
const MAGIC_NUMBERS: ReadonlyArray<{ mime: string; bytes: ReadonlyArray<number | null> }> = [
  { mime: 'application/pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] }, // %PDF-
  { mime: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] }, // PNG
  { mime: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] }, // JPEG
  { mime: 'image/gif', bytes: [0x47, 0x49, 0x46, 0x38] }, // GIF8
  {
    mime: 'image/webp',
    bytes: [0x52, 0x49, 0x46, 0x46, null, null, null, null, 0x57, 0x45, 0x42, 0x50],
  }, // RIFF....WEBP
  { mime: 'image/tiff', bytes: [0x49, 0x49, 0x2a, 0x00] }, // II*\0 (LE)
  { mime: 'image/tiff', bytes: [0x4d, 0x4d, 0x00, 0x2a] }, // MM\0* (BE)
  { mime: 'application/zip', bytes: [0x50, 0x4b, 0x03, 0x04] }, // PK.. (xlsx/docx/zip)
  { mime: 'application/x-tika-ooxml', bytes: [0x50, 0x4b, 0x03, 0x04] }, // PK..
  { mime: 'application/xml', bytes: [0x3c, 0x3f, 0x78, 0x6d, 0x6c] }, // <?xml
  { mime: 'text/plain', bytes: [] }, // kein Header
];

/**
 * Prüft, ob die ersten Bytes der Datei zur gemeldeten MIME-Type passen.
 * Liefert die erkannte MIME oder null wenn keine bekannt. Bei `expectedMime`
 * darf nur passieren, wenn das erkannte MIME dazu passt oder text/plain ist
 * (Defense in Depth — wir verlassen uns nicht auf den Client-mimeType).
 */
export function detectMimeFromMagicBytes(data: Buffer): string | null {
  for (const sig of MAGIC_NUMBERS) {
    if (sig.bytes.length === 0) continue;
    if (data.length < sig.bytes.length) continue;
    let match = true;
    for (let i = 0; i < sig.bytes.length; i++) {
      const expected = sig.bytes[i];
      if (expected === null) continue; // wildcard
      if (data[i] !== expected) {
        match = false;
        break;
      }
    }
    if (match) return sig.mime;
  }
  return null;
}

// OOXML-Dateien (xlsx/docx/pptx) sind ZIP-Container — Magic-Bytes liefern für
// alle drei nur `application/zip`. Das ist keine Lüge, aber zu grob: die
// Inline-Vorschau und die Endungs-Rückableitung beim Download hängen an der
// konkreten MIME. Deshalb eine Stufe tiefer schauen.
const OOXML_MARKERS: ReadonlyArray<{ entry: string; mime: string }> = [
  {
    entry: 'xl/workbook.xml',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  },
  {
    entry: 'word/document.xml',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  {
    entry: 'ppt/presentation.xml',
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  },
];

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_FILE_SIGNATURE = 0x02014b50;
const EOCD_MIN_SIZE = 22;
/** ZIP-Kommentar ist auf 16 Bit begrenzt — weiter zurück muss nicht gesucht werden. */
const MAX_ZIP_COMMENT = 0xffff;
/** Reine Sicherheitsgrenze gegen präparierte Verzeichnisse. */
const MAX_CENTRAL_ENTRIES = 4096;

/**
 * Liest die Eintragsnamen aus dem Central Directory eines ZIP — ohne einen
 * einzigen Byte zu dekomprimieren. Uploads sind Mandanten-Daten; ein Inflate
 * an dieser Stelle wäre eine Zip-Bomben-Fläche im Validierungspfad.
 * Liefert null, wenn die Struktur nicht sauber lesbar ist (auch bei ZIP64).
 */
function readZipEntryNames(data: Buffer): string[] | null {
  const searchStart = Math.max(0, data.length - (EOCD_MIN_SIZE + MAX_ZIP_COMMENT));
  let eocd = -1;
  for (let i = data.length - EOCD_MIN_SIZE; i >= searchStart; i--) {
    if (data.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) return null;

  const entryCount = data.readUInt16LE(eocd + 10);
  const directoryOffset = data.readUInt32LE(eocd + 16);
  // 0xFFFF/0xFFFFFFFF signalisieren ZIP64 — dann fehlen die echten Werte hier.
  if (entryCount === 0xffff || directoryOffset === 0xffffffff) return null;
  if (directoryOffset >= data.length) return null;

  const names: string[] = [];
  let cursor = directoryOffset;
  for (let i = 0; i < entryCount && i < MAX_CENTRAL_ENTRIES; i++) {
    if (cursor + 46 > data.length) return null;
    if (data.readUInt32LE(cursor) !== CENTRAL_FILE_SIGNATURE) return null;
    const nameLength = data.readUInt16LE(cursor + 28);
    const extraLength = data.readUInt16LE(cursor + 30);
    const commentLength = data.readUInt16LE(cursor + 32);
    const nameStart = cursor + 46;
    if (nameStart + nameLength > data.length) return null;
    names.push(data.toString('utf8', nameStart, nameStart + nameLength));
    cursor = nameStart + nameLength + extraLength + commentLength;
  }
  return names;
}

/**
 * Verfeinert `application/zip` zur konkreten OOXML-MIME. Kein Treffer heißt:
 * es bleibt ein gewöhnliches ZIP.
 */
export function detectOoxmlMime(data: Buffer): string | null {
  const names = readZipEntryNames(data);
  if (names === null) return null;
  const entries = new Set(names);
  for (const marker of OOXML_MARKERS) {
    if (entries.has(marker.entry)) return marker.mime;
  }
  return null;
}

/**
 * Dateityp aus dem Inhalt oder null, wenn er sich nicht erkennen lässt (Text, CSV,
 * altes Office). ZIP-Container eine Stufe tiefer auflösen, sonst landet jede
 * xlsx/docx als `application/zip` in der Reihe — ohne Inline-Vorschau und ohne
 * Endung beim Download. Die Inline-Whitelist (preview-mime) enthält OOXML bewusst
 * nicht, die Auslieferung bleibt also `attachment`/octet-stream.
 */
export function detectContentMime(data: Buffer): string | null {
  const magicMime = detectMimeFromMagicBytes(data);
  return magicMime === 'application/zip' ? (detectOoxmlMime(data) ?? magicMime) : magicMime;
}

/** Formate mit fester Signatur: Ohne sie am Anfang ist eine Datei nicht von diesem Typ. */
const SIGNATURE_MIMES: ReadonlySet<string> = new Set([
  ...MAGIC_NUMBERS.filter(({ bytes }) => bytes.length > 0).map(({ mime }) => mime),
  ...OOXML_MARKERS.map(({ mime }) => mime),
]);

/** XML zählt nicht dazu: Die Deklaration `<?xml` darf fehlen. */
export function isSignatureMime(mime: string): boolean {
  return mime !== 'application/xml' && SIGNATURE_MIMES.has(mime);
}

// ---------------------------------------------------------------------------
// ClamAV-Scan via TCP (INSTREAM-Protokoll)
// ---------------------------------------------------------------------------

/** Abstand und Frist der Rückfragen während eines Scans. */
const CLAMAV_PING_MS = 2_000;
const virenscanner = new Ausfall();

/**
 * Ein Scan darf bis zu 30 Sekunden dauern, solange clamd nebenher auf PING antwortet. Steht der
 * Dienst, endet der Upload nach zwei Sekunden, die nächsten scheitern sofort.
 */
async function scanWithClamAV(data: Buffer): Promise<ScanResult> {
  // K-09: Konfiguration beim ersten Scan (./config.ts); ein ENV-Fehler lässt ihn scheitern.
  const { CLAMAV_HOST, CLAMAV_PORT } = storageConfig();
  if (!virenscanner.darfFragen()) return 'ERROR';
  return new Promise((resolve) => {
    const socket = createConnection({ host: CLAMAV_HOST, port: CLAMAV_PORT }, () => {
      // INSTREAM-Protokoll: zINSTREAM\0 + <len-prefix><chunk>… + zero-length-chunk.
      //
      // N-6: clamd bricht den Stream mit INSTREAM size limit exceeded ab, sobald
      // die Gesamtmenge StreamMaxLength (clamd.conf-Default 25 MB) übersteigt —
      // MAX_UPLOAD_BYTES liegt bei 25 MiB. Damit Grenzfälle inklusive Protokoll-
      // Overhead nicht als SCAN_ERROR enden, MUSS clamd mit StreamMaxLength
      // oberhalb dieses Limits deployt werden. Diese
      // Deploy-Konfig lebt außerhalb dieses Pakets (clamd.conf), darf beim
      // Rollout aber nicht vergessen werden.
      //
      // N-8: Backpressure. Große Dateien (bis MAX_UPLOAD_BYTES) dürfen nicht in
      // einer Schleife blind in den Socket-Puffer geschrieben werden — sonst
      // wächst der Kernel-/Node-Write-Puffer unkontrolliert. Wir respektieren
      // den Rückgabewert von socket.write() und warten bei `false` auf 'drain',
      // bevor der nächste Chunk folgt. Die INSTREAM-Semantik (4-Byte-BE-
      // Längenpräfix je Chunk, abschließender 4-Byte-Null-Terminator) bleibt
      // dabei exakt erhalten — nur das Schreiben wird gedrosselt.
      // Nimmt der Kernel alles sofort ab, laufen die Schreibvorgänge ohne Pause hintereinander: Mit
      // 4 KiB hielten 25 MB den Prozess rund 50 ms an, mit 64 KiB wenige Millisekunden.
      const chunkSize = 64 * 1024;

      const writeWithBackpressure = (buf: Buffer): Promise<void> =>
        new Promise((resolveWrite) => {
          if (socket.write(buf)) {
            resolveWrite();
          } else {
            socket.once('drain', resolveWrite);
          }
        });

      void (async () => {
        try {
          await writeWithBackpressure(Buffer.from('zINSTREAM\0'));

          for (let offset = 0; offset < data.length; offset += chunkSize) {
            const chunk = data.subarray(offset, offset + chunkSize);
            const lenBuf = Buffer.allocUnsafe(4);
            lenBuf.writeUInt32BE(chunk.length, 0);
            await writeWithBackpressure(lenBuf);
            await writeWithBackpressure(chunk);
          }

          // Terminator: 4-byte zero
          await writeWithBackpressure(Buffer.alloc(4));
        } catch {
          // Schreib-/Socket-Fehler werden über das 'error'-Event unten in ein
          // settle('ERROR') überführt; hier nichts weiter zu tun.
        }
      })();
    });

    let response = '';
    // Niedrig: settle-once-Guard — wenn 'end' und 'close' (oder 'error') beide
    // feuern, würde resolve() doppelt laufen. Plus: bei RST/abrupt-close ohne
    // 'end' hing das Promise bisher bis zum 30s-Timeout. 'close' resolved
    // jetzt auch.
    let settled = false;
    const settle = (r: ScanResult) => {
      if (settled) return;
      settled = true;
      if (r !== 'ERROR') virenscanner.antwortet();
      clearInterval(rueckfragen);
      socket.destroy();
      resolve(r);
    };
    const frageNach = async () => {
      try {
        await pingClamAv(CLAMAV_PING_MS);
        virenscanner.antwortet();
      } catch {
        if (settled) return;
        virenscanner.steht();
        settle('ERROR');
      }
    };
    const rueckfragen = setInterval(frageNach, CLAMAV_PING_MS);
    void frageNach();
    socket.on('data', (d: Buffer) => {
      response += d.toString('utf8');
    });
    socket.on('end', () => {
      // ClamAV antwortet null-terminiert (`stream: OK\0`); String#trim() lässt
      // das \0 stehen → endsWith('OK') schlägt fehl. Erst Nullbytes raus,
      // dann normales trim.
      const trimmed = response.replace(/\0+$/g, '').trim();
      if (trimmed.endsWith('OK')) {
        settle('CLEAN');
      } else if (trimmed.includes('FOUND')) {
        settle('INFECTED');
      } else {
        settle('ERROR');
      }
    });
    socket.on('error', () => {
      settle('ERROR');
    });
    socket.on('close', () => {
      // Falls 'end' nicht gefeuert hat (RST, abruptes Close), nicht ewig
      // warten. Wenn 'end' schon settled hat, ist das ein No-Op.
      settle('ERROR');
    });
    socket.setTimeout(30_000, () => {
      settle('ERROR');
    });
  });
}

/**
 * Öffentlicher Wrapper um den internen ClamAV-INSTREAM-Scan — nutzt EXAKT
 * denselben Pfad wie die Upload-Pipeline (Chunking, Backpressure, StreamMax-
 * Length-Verhalten). Für den Deploy-Readiness-Check (deploy-readiness.ts):
 * dort wird u. a. mit einem Payload in App-Upload-Größe geprüft, ob clamd
 * `StreamMaxLength` >= `MAX_UPLOAD_BYTES` deployt ist (N-6), und mit EICAR, ob
 * überhaupt Signaturen geladen sind.
 */
export async function scanBytes(data: Buffer): Promise<ScanResult> {
  return scanWithClamAV(data);
}

// ---------------------------------------------------------------------------
// Filename-Sanitizer für Content-Disposition
// ---------------------------------------------------------------------------

/**
 * Defense in Depth gegen Header-Injection (S17): filename darf weder CR/LF
 * noch Backslash/Quote enthalten, sonst kann ein bösartiger Dateiname
 * zusätzliche Response-Header smuggeln. Die Download-Routes reichen den Wert
 * via Template-String direkt in den Content-Disposition-Header ein.
 *
 * Exportiert (N6), damit preview-mime.ts denselben Sanitizer verwendet —
 * vorher hatten wir zwei abweichende Whitelisten für denselben Header.
 */
export function sanitizeFilenameForHeader(name: string): string {
  // Ab CR/LF alles verwerfen: ein Angreifer darf keinen pseudo-Header-Namen
  // hinter dem Zeilenumbruch in den sichtbaren Dateinamen retten.
  const firstLine = name.split(/[\r\n]/)[0] ?? '';
  // \\, " entfernen; auch Control-Chars (0x00-0x1F und DEL 0x7F) raus. Node
  // lehnt 0x7F im Header-Wert wie die übrigen Steuerzeichen mit
  // ERR_INVALID_CHAR ab; Download und Vorschau scheiterten daran.
  // Zusätzlich Non-Latin-1 (>= U+0100) ersetzen: HTTP-Header-Werte müssen
  // ByteString (<=255) sein, sonst wirft Node "Cannot convert argument to a
  // ByteString" (z. B. EM DASH U+2014 in "Vollmacht — …"). Betrifft Preview-
  // und Download-Content-Disposition. Umlaute (äöüß <=255) bleiben erhalten.
  return (
    firstLine
      .replace(/[\u0100-\uFFFF]/g, '_')
      // eslint-disable-next-line no-control-regex
      .replace(/[\\"\x00-\x1F\x7F]/g, '')
      .trim()
      .slice(0, 200) || 'download'
  );
}

// ---------------------------------------------------------------------------
// Lesen gespeicherter Objekte (R-05): EIN Leseweg für Bytes und Streams
//
// Vorher standen GetObjectCommand, Chunk-Schleife, Buffer.concat und
// SHA-256-Vergleich viermal im Web-Code, und ob die Integrität geprüft wurde,
// hing vom Pfad ab. Jetzt prüfen fetchVerifiedObjectBytes und
// streamVerifiedObject jede bekannte Erwartung (Größe, SHA-256) immer, mit
// gemeinsamem Größenlimit. Alle Leser mit gespeicherter Fassung übergeben
// Größe und SHA-256; den ungeprüften Stream-Leser (streamObject) gibt es nicht
// mehr. fetchObjectBytes bleibt nur für Objekte ohne gespeicherte Erwartung
// (Bereitschaftsprobe, Engine-Rohergebnisse) und nutzt denselben Leseweg.
// ---------------------------------------------------------------------------

/** Ort eines gespeicherten Objekts; `versionId` bindet die Fassung (DOC-VERSION-IMMUTABILITY-001). */
export interface StoredObjectRef {
  bucket: string;
  key: string;
  versionId?: string | null;
}

/** Erwartete Merkmale der gebundenen Fassung — jeder bekannte Wert wird geprüft. */
export interface StoredObjectIntegrity {
  sizeBytes?: bigint | number | null;
  /** SHA-256 als Hex-String (exakter Vergleich) oder als Rohbytes. */
  sha256?: string | Uint8Array | null;
}

export interface StoredObjectReadOptions {
  /** Obergrenze in Bytes (Default MAX_UPLOAD_BYTES). */
  maxBytes?: number;
  /** Längeres Zeitlimit und keine gemeinsame Pause (getGeduldigerS3Client). */
  geduldig?: boolean;
}

function expectedObjectSize(integrity: StoredObjectIntegrity): number | null {
  if (integrity.sizeBytes == null) return null;
  const size = Number(integrity.sizeBytes);
  // Eine unlesbare Erwartung ist nie erfüllbar: fail-closed statt ungeprüft.
  if (!Number.isSafeInteger(size) || size < 0) {
    throw new StoredObjectError('SIZE_MISMATCH', 'Ungültige erwartete Objektgröße.');
  }
  return size;
}

/** Zählt, deckelt und hasht die gelesenen Bytes; `finish` prüft Größe und SHA-256. */
class StoredObjectVerifier {
  private readonly hash = createHash('sha256');
  private received = 0;

  constructor(
    private readonly maxBytes: number,
    private readonly size: number | null,
    private readonly sha256: string | Uint8Array | null,
  ) {}

  push(chunk: Uint8Array): void {
    this.received += chunk.byteLength;
    if (this.size !== null && this.received > this.size) {
      throw new StoredObjectError('OVERFLOW', 'Objekt ist größer als die gebundene Fassung.');
    }
    if (this.received > this.maxBytes) {
      throw new StoredObjectError('TOO_LARGE', 'Objekt überschreitet das Limit (Streaming).');
    }
    this.hash.update(chunk);
  }

  finish(): void {
    if (this.size !== null && this.received !== this.size) {
      throw new StoredObjectError('SIZE_MISMATCH', 'Objektgröße weicht von der Fassung ab.');
    }
    if (this.sha256 === null) return;
    const digest = this.hash.digest();
    const matches =
      typeof this.sha256 === 'string'
        ? digest.toString('hex') === this.sha256
        : digest.equals(Buffer.from(this.sha256));
    if (!matches) {
      throw new StoredObjectError('HASH_MISMATCH', 'SHA-256 weicht von der Fassung ab.');
    }
  }
}

interface OpenedStoredObject {
  body: Readable;
  contentLength: number | null;
  contentType: string | null;
  size: number | null;
}

async function openStoredObject(
  ref: StoredObjectRef,
  integrity: StoredObjectIntegrity,
  maxBytes: number,
  geduldig = false,
): Promise<OpenedStoredObject> {
  const size = expectedObjectSize(integrity);
  if (size !== null && size > maxBytes) {
    throw new StoredObjectError('TOO_LARGE', `Objekt (${size} B) überschreitet das Limit.`);
  }
  const result = await (geduldig ? getGeduldigerS3Client() : s3).send(
    new GetObjectCommand({ Bucket: ref.bucket, Key: ref.key, ...versionReadInput(ref.versionId) }),
  );
  const body = result.Body as Readable | undefined;
  if (!body) throw new StoredObjectError('MISSING_BODY', 'Objekt ohne lesbaren Inhalt.');
  const contentLength = typeof result.ContentLength === 'number' ? result.ContentLength : null;
  // Body vor dem Werfen schliessen — sonst bleibt die S3-Verbindung bis zum
  // Socket-Timeout offen.
  if (contentLength !== null && contentLength > maxBytes) {
    body.destroy?.();
    throw new StoredObjectError(
      'TOO_LARGE',
      `Objekt (${contentLength} B) überschreitet das Limit.`,
    );
  }
  if (contentLength !== null && size !== null && contentLength !== size) {
    body.destroy?.();
    throw new StoredObjectError('LENGTH_MISMATCH', 'Objektlänge weicht von der Fassung ab.');
  }
  return { body, contentLength, contentType: result.ContentType ?? null, size };
}

function asBytes(chunk: unknown): Uint8Array {
  return chunk instanceof Uint8Array ? chunk : Buffer.from(chunk as ArrayBuffer);
}

/**
 * Liest ein Objekt vollständig und prüft jede bekannte Erwartung (Größe,
 * SHA-256) vor der Rückgabe. Für Pfade, die Bytes erst nach bestandener
 * Prüfung freigeben oder auditieren dürfen. Bei bekannter Größe entsteht der
 * Zielpuffer genau einmal; das Ergebnis taugt ohne weitere Kopie als
 * Response-Body (siehe bytesResponseBody).
 */
export async function fetchVerifiedObjectBytes(
  ref: StoredObjectRef,
  integrity: StoredObjectIntegrity = {},
  options: StoredObjectReadOptions = {},
): Promise<Buffer<ArrayBuffer>> {
  const maxBytes = options.maxBytes ?? MAX_UPLOAD_BYTES;
  const opened = await openStoredObject(ref, integrity, maxBytes);
  const verifier = new StoredObjectVerifier(maxBytes, opened.size, integrity.sha256 ?? null);
  const target = opened.size !== null ? Buffer.from(new ArrayBuffer(opened.size)) : null;
  const chunks: Uint8Array[] = [];
  let offset = 0;
  try {
    for await (const part of opened.body) {
      const chunk = asBytes(part);
      verifier.push(chunk);
      if (target) target.set(chunk, offset);
      else chunks.push(chunk);
      offset += chunk.byteLength;
    }
    verifier.finish();
  } catch (error) {
    opened.body.destroy?.();
    throw error;
  }
  return target ?? Buffer.concat(chunks, offset);
}

/** Prüft ein Objekt gegen die Erwartung, ohne es im Speicher zu halten. */
async function verifyStoredObject(
  ref: StoredObjectRef,
  integrity: StoredObjectIntegrity,
  options: StoredObjectReadOptions = {},
): Promise<void> {
  const maxBytes = options.maxBytes ?? MAX_UPLOAD_BYTES;
  const opened = await openStoredObject(ref, integrity, maxBytes);
  const verifier = new StoredObjectVerifier(maxBytes, opened.size, integrity.sha256 ?? null);
  try {
    for await (const part of opened.body) verifier.push(asBytes(part));
    verifier.finish();
  } catch (error) {
    opened.body.destroy?.();
    throw error;
  }
}

/**
 * Bytes ohne gespeicherte Erwartung (Bereitschaftsprobe, Engine-Rohergebnisse),
 * mit Größenlimit. Leser mit gespeicherter Fassung verwenden
 * fetchVerifiedObjectBytes mit Größe und SHA-256.
 */
export async function fetchObjectBytes(
  bucket: string,
  storageKey: string,
  storageVersionId?: string | null,
): Promise<Buffer> {
  return fetchVerifiedObjectBytes({ bucket, key: storageKey, versionId: storageVersionId });
}

export interface VerifiedObjectStream {
  body: ReadableStream<Uint8Array>;
  contentLength: number | null;
  contentType: string | null;
}

/**
 * Streamt ein Objekt und prüft dabei jede bekannte Erwartung. Eine Abweichung
 * lässt den Stream am Ende (bzw. beim ersten überzähligen Byte) mit
 * StoredObjectError fehlschlagen; die HTTP-Antwort bricht dann ab statt
 * vollständig zu erscheinen. Das letzte Stück wird erst nach bestandener
 * Prüfung freigegeben: Sonst hätte der Client bei gesetzter Content-Length
 * bereits alle (abweichenden) Bytes, bevor der Hash am Ende scheitert. Pfade,
 * die Bytes erst nach bestandener Prüfung freigeben dürfen, verwenden
 * fetchVerifiedObjectBytes.
 */
export async function streamVerifiedObject(
  ref: StoredObjectRef,
  integrity: StoredObjectIntegrity = {},
  options: StoredObjectReadOptions = {},
): Promise<VerifiedObjectStream> {
  const maxBytes = options.maxBytes ?? MAX_UPLOAD_BYTES;
  const opened = await openStoredObject(ref, integrity, maxBytes, options.geduldig);
  const verifier = new StoredObjectVerifier(maxBytes, opened.size, integrity.sha256 ?? null);
  const receiverTook = ignoreReceiverPauses(opened.body);
  const source = Readable.toWeb(opened.body) as ReadableStream<Uint8Array>;
  let held: Uint8Array | null = null;
  const body = source.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      // Läuft erst, wenn der Empfänger liest (highWaterMark der Leseseite ist 0).
      transform(chunk, controller) {
        receiverTook();
        verifier.push(chunk);
        if (chunk.byteLength === 0) return;
        if (held) controller.enqueue(held);
        held = chunk;
      },
      flush(controller) {
        verifier.finish();
        if (held) controller.enqueue(held);
      },
    }),
  );
  return {
    body,
    contentLength: opened.contentLength ?? opened.size,
    contentType: opened.contentType,
  };
}

/** Umfang der Typprüfung per Range-Request (Magic Bytes stehen am Dateianfang). */
export const OBJECT_HEAD_BYTES = 1024;

/**
 * Liest nur den Anfang eines Objekts per Range-Request — für die
 * Typerkennung (Magic Bytes) statt die ganze Datei zu laden. Ein Store ohne
 * Range-Unterstützung wird nach `length` Bytes nicht weitergelesen.
 */
export async function fetchObjectHead(
  ref: StoredObjectRef,
  length: number = OBJECT_HEAD_BYTES,
): Promise<Buffer> {
  if (!Number.isSafeInteger(length) || length <= 0) {
    throw new RangeError('fetchObjectHead: Länge muss eine positive Ganzzahl sein.');
  }
  let body: Readable | undefined;
  try {
    const result = await s3.send(
      new GetObjectCommand({
        Bucket: ref.bucket,
        Key: ref.key,
        ...versionReadInput(ref.versionId),
        Range: `bytes=0-${length - 1}`,
      }),
    );
    body = result.Body as Readable | undefined;
  } catch (error) {
    // 416: Range eines leeren Objekts — es gibt keine Kopfbytes.
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status === 416 || (error as Error).name === 'InvalidRange') return Buffer.alloc(0);
    throw error;
  }
  if (!body) throw new StoredObjectError('MISSING_BODY', 'Objekt ohne lesbaren Inhalt.');
  const chunks: Buffer[] = [];
  let received = 0;
  try {
    for await (const part of body) {
      const chunk = Buffer.from(asBytes(part));
      chunks.push(chunk.subarray(0, length - received));
      received += chunk.byteLength;
      if (received >= length) break;
    }
  } finally {
    body.destroy?.();
  }
  return Buffer.concat(chunks);
}

/**
 * Response-Body aus einem fertigen Puffer, ohne ihn zu kopieren: ein Stream
 * mit genau einem Chunk. `new NextResponse(new Uint8Array(buf))` kopierte
 * zweimal (Konstruktor und Body-Extraktion der Fetch-Implementierung).
 */
export function bytesResponseBody(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

/**
 * Kennung, die S3 einem Objekt aus der Zeit vor der Versionierung des Buckets gibt. Zum
 * Löschen gültig, als gebundene Fassung einer Datei nicht (versionReadInput).
 */
export const NULL_VERSION_ID = 'null';

/** DOC-VERSION-IMMUTABILITY-001: a known version must never fall back to a mutable key. */
function versionReadInput(storageVersionId: string | null | undefined): { VersionId?: string } {
  if (storageVersionId == null) return {};
  if (!storageVersionId.trim() || storageVersionId === NULL_VERSION_ID) {
    throw new Error('STORAGE_VERSION_ID_INVALID: Ungültige gebundene Objektversion.');
  }
  return { VersionId: storageVersionId };
}

/**
 * Löscht jede Fassung und jeden Delete-Marker eines Schlüssels. Alle Buckets mit Kanzleidateien
 * sind versioniert; ein DeleteObject ohne Fassung verdeckte die Datei dort nur. Ein Objekt aus der
 * Zeit davor trägt die Nullversion. Unter Object Lock scheitert der Aufruf bis zum Fristende.
 */
export async function deleteObject(bucket: string, storageKey: string): Promise<void> {
  const versionIds = new Set<string>();
  for await (const page of listObjectVersionPages(bucket, storageKey)) {
    for (const item of [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])]) {
      // Die Liste nennt nur, was mit dem Schlüssel beginnt; bei gleicher Länge ist er es selbst.
      // Den Text zu vergleichen übersähe Schlüssel, deren Steuerzeichen SeaweedFS darin ersetzt.
      if (item.Key?.length === storageKey.length && item.VersionId) versionIds.add(item.VersionId);
    }
  }
  for (const VersionId of versionIds) {
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: storageKey, VersionId }));
  }
}

/**
 * Löscht exakt die persistierte S3-Objektversion und verifiziert anschließend,
 * dass genau diese Version nicht mehr als Inhaltsversion oder Delete Marker
 * vorhanden ist. Andere legitime Versionen desselben Schlüssels dürfen
 * bestehen bleiben. Ohne VersionId wäre ein Delete in versionierten Buckets
 * nur ein unsichtbar machender Marker und keine physische Vernichtung.
 */
export async function deleteObjectVersion(
  bucket: string,
  storageKey: string,
  storageVersionId: string,
  options: { bypassGovernanceRetention?: boolean } = {},
): Promise<void> {
  if (!storageVersionId.trim()) {
    throw new Error('STORAGE_VERSION_ID_MISSING: Physische Löschung nicht nachweisbar.');
  }

  await s3.send(
    new DeleteObjectCommand({
      Bucket: bucket,
      Key: storageKey,
      VersionId: storageVersionId,
      ...(options.bypassGovernanceRetention ? { BypassGovernanceRetention: true } : {}),
    }),
  );

  for await (const page of listObjectVersionPages(bucket, storageKey)) {
    const exactVersionRemains =
      page.Versions?.some(
        (item) => item.Key === storageKey && item.VersionId === storageVersionId,
      ) ?? false;
    const exactMarkerRemains =
      page.DeleteMarkers?.some(
        (item) => item.Key === storageKey && item.VersionId === storageVersionId,
      ) ?? false;
    if (exactVersionRemains || exactMarkerRemains) {
      throw new Error(
        'STORAGE_DELETE_INCOMPLETE: Zielversion oder zugehöriger Delete Marker ist verblieben.',
      );
    }
  }
}

/**
 * Direkter Bytes-Upload OHNE Virus-Scan/Dokument-Semantik — für intern erzeugte
 * Blobs (z. B. gzip-rawResult, Subsumtions-Archiv). NICHT für Mandanten-Uploads
 * (die laufen über prepareBytesCommitWithTier/commitPreparedBytes inkl. ClamAV-Scan).
 *
 * `retainUntil` setzt Object-Lock (revisionssicher bis zu dem Datum) — der
 * Ziel-Bucket MUSS Object-Lock-fähig sein (GoBD/GwG-Buckets sind es).
 *
 * N-7: Der Lock-Modus wird NICHT mehr hart auf COMPLIANCE verdrahtet, sondern
 * aus dem `tier` via `lockModeForTier` abgeleitet (GWG → GOVERNANCE, sonst
 * COMPLIANCE). Ohne `tier` bleibt COMPLIANCE der sichere Default (Back-Compat
 * für bestehende GoBD-Aufrufer). GwG-Objekte MÜSSEN `tier: 'GWG'` übergeben,
 * damit die von § 8 Abs. 4 Satz 4 GwG geforderte Frühlöschung technisch möglich
 * bleibt (siehe lockModeForTier).
 */
export async function putObjectBytes(
  bucket: string,
  storageKey: string,
  bytes: Buffer,
  opts: { contentType?: string; retainUntil?: Date | null; tier?: ProtectionTier } = {},
): Promise<void> {
  if (bytes.length > MAX_UPLOAD_BYTES) {
    throw new UploadRejectedError(
      'TOO_LARGE',
      `Objekt (${bytes.length} B) überschreitet das Limit.`,
    );
  }
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: storageKey,
      Body: bytes,
      ContentLength: bytes.length,
      ContentType: opts.contentType ?? 'application/octet-stream',
      ...(opts.retainUntil
        ? {
            ObjectLockMode: opts.tier ? lockModeForTier(opts.tier) : ('COMPLIANCE' as const),
            ObjectLockRetainUntilDate: opts.retainUntil,
          }
        : {}),
    }),
  );
}

// ---------------------------------------------------------------------------
// Geteilter Kern: Bytes scannen und einen festen Upload vorbereiten; danach
// exakt diese Absicht in den Ziel-Bucket schreiben. ClamAV läuft synchron VOR
// dem Upload — eine infizierte Datei erreicht nie den Bucket, aus dem sie
// jemand liest. Uploads aus dem Portal nimmt vorher der Eingang auf
// (./eingang.ts); von dort prüft sie der Worker.
// ---------------------------------------------------------------------------

/**
 * Die Schutzstufe (NONE/GWG/GOBD) bestimmt Bucket, Object-Lock und Aufbewahrung.
 * Eigene Datei-Typen tragen ihre Stufe selbst; der Aufrufer löst Typ und Stufe auf.
 * Zwischen Vorbereitung und commitPreparedBytes liegt immer die dauerhafte
 * Speicherabsicht (DOC-UPLOAD-JOURNAL-001).
 */
export async function prepareBytesCommitWithTier(input: {
  fileData: Buffer;
  tier: ProtectionTier;
  tenantId: string;
  /** ClamAV-Scan überspringen — NUR für Bytes, die die App selbst erzeugt hat
   *  (z. B. ZUGFeRD-Archiv), und für Dateien, die in den Eingang gehen: Die prüft
   *  der Worker, bevor er sie ablegt. */
  skipScan?: boolean;
  /** GOBD-Belegart für die belegart-abhängige Aufbewahrungsfrist (BEG IV:
   *  Rechnungen 8 J.). Ohne Angabe gilt bei GOBD die 10-Jahres-Frist. Ohne
   *  Schutzstufe legt sie interne Unterlagen in den Bucket ohne Portalzugang. */
  classification?: string;
  /** Fachlich bestimmtes Aufbewahrungsintervall des Datei-Typs. Für GOBD
   *  ausschließlich 6, 8 oder 10; verhindert pauschale Zehnjahres-Locks. */
  retentionYears?: number;
  /** Fachlicher Anker des Fristbeginn-Jahres, z. B. Dokumentanlage beim
   *  Retagging. Verhindert, dass bloßes Umklassifizieren die Frist neu startet. */
  retentionAnchor?: Date;
}): Promise<PreparedBytesCommit> {
  const { fileData, tier, tenantId, skipScan, classification, retentionYears, retentionAnchor } =
    input;
  if (fileData.length > MAX_UPLOAD_BYTES) {
    throw new UploadRejectedError(
      'TOO_LARGE',
      `Datei überschreitet das Limit von ${MAX_UPLOAD_BYTES} Bytes.`,
    );
  }
  if (retentionYears !== undefined) {
    if (tier === 'GOBD' && ![6, 8, 10].includes(retentionYears)) {
      throw new UploadRejectedError(
        'INVALID_RETENTION_YEARS',
        'GOBD erlaubt nur 6, 8 oder 10 Jahre.',
      );
    }
    if (tier !== 'GOBD') {
      throw new UploadRejectedError(
        'INVALID_RETENTION_YEARS',
        'Individuelle Jahre sind nur für GOBD zulässig.',
      );
    }
  }

  if (!skipScan) {
    const scanResult = await scanWithClamAV(fileData);
    if (scanResult === 'INFECTED') {
      throw new UploadRejectedError('INFECTED', 'Datei wurde von ClamAV als infiziert markiert.');
    }
    if (scanResult === 'ERROR') {
      throw new UploadRejectedError('SCAN_ERROR', 'ClamAV-Scan fehlgeschlagen.');
    }
  }

  const contentSha256 = await sha256(fileData);
  // M-2: Magic-Bytes-Detection. Caller (Route) sollte detectedMime statt der
  // Client-gemeldeten mimeType in die Document-Reihe schreiben — verhindert
  // Browser-Sniffing-Missbrauch (text/html als image/jpeg ausgeben).
  const detectedMime = detectContentMime(fileData);
  // iter55: Bucket/Lock/Frist hängen an der SCHUTZSTUFE, nicht mehr an der
  // rohen Klassifikation (eigene Typen können beliebige Stufen tragen).
  const targetBucket = getBucketForTier(tier, classification);
  const uploadNow = new Date();
  const yyyy = uploadNow.getUTCFullYear();
  const mm = String(uploadNow.getUTCMonth() + 1).padStart(2, '0');
  const randomId = crypto.randomUUID();
  const targetKey = `tenants/${tenantId}/${tier.toLowerCase()}/${yyyy}/${mm}/${randomId}.bin`;
  // GOBD: belegart-abhängige Frist (8 J. Rechnungen, sonst 10 — BEG IV). Ohne
  // classification bleibt es bei 10 (Verhalten wie bisher). GWG/NONE: tier-Default.
  const retentionUntil =
    tier === 'GOBD'
      ? retentionYears
        ? retentionUntilForYears(retentionYears, retentionAnchor ?? uploadNow)
        : gobdRetentionUntilFor(classification, retentionAnchor ?? uploadNow)
      : retentionForTier(tier, uploadNow);
  const locked = tier !== 'NONE';

  return {
    tier,
    tenantId,
    targetBucket,
    targetKey,
    sha256: contentSha256,
    sizeBytes: BigInt(fileData.length),
    immutable: locked,
    retentionUntil,
    detectedMime,
  };
}

/** Dieselben Bytes wie beim Vorbereiten? Gibt ihren SHA-256 zurück. */
export async function assertPreparedBytes(
  fileData: Buffer,
  prepared: PreparedBytesCommit,
): Promise<Buffer> {
  if (BigInt(fileData.length) !== prepared.sizeBytes) {
    throw new Error('PREPARED_UPLOAD_MISMATCH: Dateigröße hat sich nach dem Scan geändert.');
  }
  const inhaltshash = await sha256(fileData);
  if (!inhaltshash.equals(prepared.sha256)) {
    throw new Error('PREPARED_UPLOAD_MISMATCH: Dateiinhalt hat sich nach dem Scan geändert.');
  }
  return inhaltshash;
}

/**
 * Die Signatur schließt den Hash des Inhalts ein. Steht er schon da, rechnet das SDK ihn
 * nicht noch einmal in der Ereignisschleife.
 */
export function mitInhaltshash(put: PutObjectCommand, inhaltshash: Buffer): PutObjectCommand {
  put.middlewareStack.add(
    (next) => (args) => {
      const { headers } = args.request as { headers: Record<string, string> };
      headers['x-amz-content-sha256'] = inhaltshash.toString('hex');
      return next(args);
    },
    { step: 'build', name: 'bekannterInhaltshash' },
  );
  return put;
}

/**
 * Schreibt exakt eine zuvor vorbereitete Upload-Absicht. Hash und Größe werden
 * erneut geprüft, damit PENDING-Metadaten und unveränderbare Bytes identisch
 * bleiben.
 */
export async function commitPreparedBytes(input: {
  fileData: Buffer;
  prepared: PreparedBytesCommit;
}): Promise<CommitDocumentResult> {
  const { fileData, prepared } = input;
  const inhaltshash = await assertPreparedBytes(fileData, prepared);
  const buckets = [
    getBucketForTier(prepared.tier),
    getBucketForTier(prepared.tier, 'STAFF_PRIVATE'),
  ];
  if (!buckets.includes(prepared.targetBucket)) {
    throw new Error('PREPARED_UPLOAD_MISMATCH: Ziel-Bucket passt nicht zur Schutzstufe.');
  }
  const mustBeImmutable = prepared.tier !== 'NONE';
  if (
    prepared.immutable !== mustBeImmutable ||
    (mustBeImmutable && !prepared.retentionUntil) ||
    (!mustBeImmutable && prepared.retentionUntil !== null)
  ) {
    throw new Error('PREPARED_UPLOAD_MISMATCH: Object-Lock passt nicht zur Schutzstufe.');
  }
  const expectedPrefix = `tenants/${prepared.tenantId}/${prepared.tier.toLowerCase()}/`;
  if (!prepared.targetKey.startsWith(expectedPrefix)) {
    throw new Error('PREPARED_UPLOAD_MISMATCH: Zielschlüssel passt nicht zum Mandanten.');
  }

  const put = new PutObjectCommand({
    Bucket: prepared.targetBucket,
    Key: prepared.targetKey,
    Body: fileData,
    ContentLength: fileData.length,
    // Bedingter PUT macht auch SDK-Retries nach verloren gegangener
    // Erfolgsantwort idempotent: Unter dem Intent-Key darf exakt eine
    // Objektversion entstehen.
    IfNoneMatch: '*',
    ...(prepared.immutable && prepared.retentionUntil
      ? {
          ObjectLockMode: lockModeForTier(prepared.tier),
          ObjectLockRetainUntilDate: prepared.retentionUntil,
        }
      : {}),
  });
  let putResult: PutObjectCommandOutput;
  try {
    putResult = await s3.send(mitInhaltshash(put, inhaltshash));
  } catch (putError) {
    // Ein Timeout kann bedeuten, dass S3 den ersten PUT bereits committed hat.
    // Den festen Key deshalb exakt inventarisieren statt blind erneut zu
    // schreiben. Null bedeutet nachweislich: kein Objekt vorhanden.
    const recovered = await recoverPreparedBytesCommit(prepared);
    if (recovered) return recovered;
    throw putError;
  }
  const storageVersionId = await resolveStorageVersionId(
    prepared.targetBucket,
    prepared.targetKey,
    putResult.VersionId,
  );
  if (prepared.immutable && !storageVersionId) {
    throw new Error(
      'STORAGE_VERSION_ID_MISSING: Object-Lock-Upload lieferte keine nachweisbare VersionId.',
    );
  }

  return {
    targetBucket: prepared.targetBucket,
    targetKey: prepared.targetKey,
    storageVersionId,
    sha256: Buffer.from(prepared.sha256),
    sizeBytes: prepared.sizeBytes,
    immutable: prepared.immutable,
    retentionUntil: prepared.retentionUntil,
    detectedMime: prepared.detectedMime,
  };
}

/** Wirft, wenn der Objektspeicher nicht antwortet oder der Bucket fehlt. */
export async function assertBucketReachable(bucket: string): Promise<void> {
  await s3.send(new HeadBucketCommand({ Bucket: bucket }));
}

/**
 * Rekonstruiert einen mehrdeutigen/abgebrochenen Prepared-Commit anhand des
 * dauerhaft journalisierten Keys. Genau eine Version mit identischen Bytes ist
 * zulässig; mehrere Versionen oder Delete-Marker bleiben ein harter Ops-Fehler.
 *
 * Objekte aus der Zeit, als `general` (Schutzstufe NONE) nicht versioniert war, tragen
 * die Nullversion; das Ergebnis nennt dann wie damals nach dem PUT keine Version. Ein
 * geschützter Upload ohne echte Version bleibt ein Fehler.
 */
export async function recoverPreparedBytesCommit(
  prepared: PreparedBytesCommit,
): Promise<CommitDocumentResult | null> {
  const versions = new Set<string>();
  for await (const page of listObjectVersionPages(prepared.targetBucket, prepared.targetKey)) {
    if (page.DeleteMarkers?.some((marker) => marker.Key === prepared.targetKey)) {
      throw new Error('PREPARED_UPLOAD_DELETE_MARKER: Intent-Key enthält einen Delete-Marker.');
    }
    for (const version of page.Versions ?? []) {
      if (version.Key !== prepared.targetKey) continue;
      const unversioned = version.VersionId === NULL_VERSION_ID;
      if (!version.VersionId || (unversioned && prepared.immutable)) {
        throw new Error('STORAGE_VERSION_ID_MISSING: Intent-Version ist nicht eindeutig belegt.');
      }
      versions.add(version.VersionId);
    }
  }
  if (versions.size === 0) return null;
  if (versions.size !== 1) {
    throw new Error('PREPARED_UPLOAD_MULTIPLE_VERSIONS: Intent-Key enthält mehrere Versionen.');
  }

  const [versionId] = versions;
  const storageVersionId = versionId === NULL_VERSION_ID ? null : versionId!;
  try {
    await verifyStoredObject(
      { bucket: prepared.targetBucket, key: prepared.targetKey, versionId: storageVersionId },
      { sizeBytes: prepared.sizeBytes, sha256: prepared.sha256 },
    );
  } catch (error) {
    if (error instanceof StoredObjectError && error.integrityViolation) {
      throw new Error(
        'PREPARED_UPLOAD_MISMATCH: Persistiertes Objekt stimmt nicht mit Intent überein.',
        { cause: error },
      );
    }
    throw error;
  }

  return {
    targetBucket: prepared.targetBucket,
    targetKey: prepared.targetKey,
    storageVersionId,
    sha256: Buffer.from(prepared.sha256),
    sizeBytes: prepared.sizeBytes,
    immutable: prepared.immutable,
    retentionUntil: prepared.retentionUntil,
    detectedMime: prepared.detectedMime,
  };
}

async function resolveStorageVersionId(
  bucket: string,
  storageKey: string,
  putVersionId: string | undefined,
): Promise<string | null> {
  if (putVersionId && putVersionId !== NULL_VERSION_ID) return putVersionId;
  for await (const page of listObjectVersionPages(bucket, storageKey)) {
    const exact = page.Versions?.find(
      (item) =>
        item.Key === storageKey &&
        item.IsLatest &&
        item.VersionId &&
        item.VersionId !== NULL_VERSION_ID,
    );
    if (exact?.VersionId) return exact.VersionId;
  }
  return null;
}

/**
 * ListObjectVersions ist paginiert. Gerade bei der Vernichtung darf ein alter
 * Inhalt auf einer Folgeseite nicht als "gelöscht" übersehen werden. Fehlende
 * Fortsetzungsmarker bei `IsTruncated=true` sind ebenfalls ein harter Fehler.
 */
export async function* listObjectVersionPages(bucket: string, prefix: string) {
  let keyMarker: string | undefined;
  let versionIdMarker: string | undefined;

  for (;;) {
    const page = await s3.send(
      new ListObjectVersionsCommand({
        Bucket: bucket,
        Prefix: prefix,
        ...(keyMarker ? { KeyMarker: keyMarker } : {}),
        ...(versionIdMarker ? { VersionIdMarker: versionIdMarker } : {}),
      }),
    );
    yield page;
    if (!page.IsTruncated) return;
    if (!page.NextKeyMarker) {
      throw new Error('STORAGE_VERSION_LIST_INCOMPLETE: Fortsetzungsmarker fehlt.');
    }
    if (page.NextKeyMarker === keyMarker && page.NextVersionIdMarker === versionIdMarker) {
      throw new Error('STORAGE_VERSION_LIST_INCOMPLETE: Fortsetzungsmarker wiederholt sich.');
    }
    keyMarker = page.NextKeyMarker;
    versionIdMarker = page.NextVersionIdMarker;
  }
}
