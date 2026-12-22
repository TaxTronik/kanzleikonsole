// =============================================================================
// Unveränderbarkeit ausgestellter Belege.
//
// Fachregel TX1-GOB-001 (docs/fachregeln.md): Beim Ausstellen wird ein Hash
// über den eingefrorenen Belegstand und die erzeugten Dateien gebildet. Später
// veränderliche Angaben (Zahlstatus, Verweis auf einen Stornobeleg) gehören
// nicht dazu. Die Prüfung rechnet den Hash nach.
// =============================================================================

import { canonicalJson, sha256Hex } from './hash';
import type { AuditEntry } from './store';
import type { TravelStatement } from './travel';
import type { Document, StoredFile } from './types';

const MUTABLE: ReadonlyArray<keyof Document> = [
  'status',
  'updatedAt',
  'paidAt',
  // Teilzahlungen und Skonto vom Kontoauszug (TX1-BNK-001).
  'partPayments',
  'discountCents',
  // Was die Bank vom Geld einer stornierten Rechnung noch nicht zurückgebucht hat (TX1-STO-001).
  'keptCents',
  // Rückzahlung des Geldes einer stornierten Rechnung (TX1-STO-001), wie der Zahlungstag.
  'refundedAt',
  // Ebenso, zu welcher anderen Rechnung dieses Geld gehört (TX1-STO-001).
  'paymentToDocumentId',
  // Ob erst diese Zuordnung die andere Rechnung als bezahlt vermerkt hat.
  'paymentToMarkedPaid',
  // Der Versand ändert den Beleg nicht, nur den Vermerk, dass er verschickt ist.
  'sentAt',
  'sentTo',
  'sendingSince',
  'cancelledByDocumentId',
  'invoiceId',
  'contentHash',
];

export type FileHash = Pick<StoredFile, 'documentId' | 'kind' | 'sha256'>;

export function frozenPart(doc: Document): Partial<Document> {
  const copy: Partial<Document> = { ...doc };
  for (const key of MUTABLE) delete copy[key];
  return copy;
}

export async function documentHash(doc: Document, files: readonly FileHash[]): Promise<string> {
  const fileHashes = files
    .filter((file) => file.documentId === doc.id)
    .map((file) => [file.kind, file.sha256] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return sha256Hex(canonicalJson({ document: frozenPart(doc), files: fileHashes }));
}

/** Hash über den gesamten Inhalt einer Fahrtkostenabrechnung. */
export function travelStatementHash(
  statement: Omit<TravelStatement, 'contentHash'> & { contentHash?: string },
): Promise<string> {
  const { contentHash: _contentHash, ...body } = statement;
  return sha256Hex(canonicalJson(body));
}

/** So viele Protokolleinträge rechnet die Prüfung gleichzeitig nach. */
const AUDIT_BLOCK = 256;

/**
 * Kennung des ersten Protokolleintrags, dessen Verkettung nicht stimmt (oder
 * `null`). Erst die Verweise der Einträge aufeinander, das kostet nichts; dann
 * die Hashes, blockweise gleichzeitig statt einer nach dem anderen. Das
 * Protokoll wächst mit jedem Tag, und die Startseite prüft es bei jedem Aufruf.
 * `before`: der Hash des Eintrags vor dem ersten, wenn `entries` nicht vorn beginnt.
 */
export async function brokenAuditLink(
  entries: readonly AuditEntry[],
  before: string | null = null,
): Promise<number | null> {
  let previous = before;
  let unlinked = entries.length;
  for (const [index, entry] of entries.entries()) {
    if (entry.prevHash !== previous) {
      unlinked = index;
      break;
    }
    previous = entry.hash;
  }
  for (let start = 0; start < unlinked; start += AUDIT_BLOCK) {
    const block = entries.slice(start, Math.min(start + AUDIT_BLOCK, unlinked));
    const expected = await Promise.all(
      block.map((entry) =>
        sha256Hex(
          `${entry.prevHash ?? ''}|${entry.at}|${entry.action}|${entry.documentId ?? ''}|${entry.detail}`,
        ),
      ),
    );
    const broken = block.find((entry, index) => expected[index] !== entry.hash);
    if (broken) return broken.seq;
  }
  return unlinked < entries.length ? entries[unlinked]!.seq : null;
}
