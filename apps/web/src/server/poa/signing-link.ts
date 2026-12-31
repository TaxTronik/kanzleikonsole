import 'server-only';

// Fachkatalog: POA-SIGNING-CONFIRMATION-001, POA-SIGNING-SNAPSHOT-001, ACCESS-TENANT-RLS-001
// =============================================================================
// Signaturlink einer Vollmacht im Portal, ohne Kontext einer Kanzlei oder Person.
//
// Was der Link öffnet, wie oft ein Code angefordert oder geraten werden darf und ob er stimmt,
// entscheidet die Datenbank (app.poa_signing_*). Dieser Prozess kennt den Code nicht, bis ihn
// die unterzeichnende Person eingibt: Der Worker erzeugt und versendet ihn.
//
// Eingabe und Ergebnis sind zwei Transaktionen. Die Datenbank vergleicht nur eine Eingabe, die
// festgeschrieben und damit gezählt ist; in einer gemeinsamen Transaktion bliebe jede Antwort
// „falsch“.
// =============================================================================

import type { DocumentClassification } from '@prisma/client';
import { instanzNameAusQuellen } from '@taxtronik/db/instanz-name';
import { withEmptyContext } from '@taxtronik/db/tenant-context';
import { hashToken } from '@/server/auth/token-hash';
import { setzeAnstoss } from '@/server/mail/kick';
import { log } from '@/server/logger';

export interface SigningView {
  subject: string;
  scope: string | null;
  signerName: string;
  signerEmail: string;
  validFrom: Date;
  validUntil: Date | null;
  hasDocument: boolean;
  tenantName: string;
}

/** Versendeter Inhalt zum Link; `null`, wenn er nichts (mehr) öffnet. */
export async function openSigningLink(rawToken: string): Promise<SigningView | null> {
  const [row] = await withEmptyContext(
    (tx) => tx.$queryRaw<Array<SigningView & { branding: unknown }>>`
      SELECT subject, scope, signer_name AS "signerName", signer_email AS "signerEmail",
             valid_from AS "validFrom", valid_until AS "validUntil",
             has_document AS "hasDocument", tenant_name AS "tenantName", branding
        FROM app.poa_signing_open(${hashToken(rawToken)})`,
  );
  if (!row) return null;
  const { branding, tenantName, ...view } = row;
  return { ...view, tenantName: instanzNameAusQuellen({ tenantName, branding }) };
}

export interface SigningDocument {
  poaId: string;
  title: string;
  classification: DocumentClassification;
  documentMimeType: string;
  versionMimeType: string | null;
  storageBucket: string;
  storageKey: string;
  storageVersionId: string | null;
  sha256: Uint8Array;
  sizeBytes: bigint;
}

/** Speicherort der versendeten Fassung; `null` ohne Dokument oder ohne Freigabe. */
export async function signingLinkDocument(rawToken: string): Promise<SigningDocument | null> {
  const [row] = await withEmptyContext(
    (tx) => tx.$queryRaw<SigningDocument[]>`
      SELECT poa_id AS "poaId", title, classification::text,
             document_mime_type AS "documentMimeType", version_mime_type AS "versionMimeType",
             storage_bucket AS "storageBucket", storage_key AS "storageKey",
             storage_version_id AS "storageVersionId", sha256, size_bytes AS "sizeBytes"
        FROM app.poa_signing_document(${hashToken(rawToken)})`,
  );
  return row ?? null;
}

export type SigningCodeResult =
  | { result: 'SENT' | 'UNCERTAIN' | 'FAILED' | 'INVALID_LINK' | 'LINK_LIMIT' }
  | { result: 'WAIT'; seconds: number };

/**
 * So lange wartet die Seite auf das Ergebnis des Versands. Verbindung und Begrüßung des
 * Mailservers dürfen zusammen 20 Sekunden dauern (packages/mail); danach ist der Ausgang für
 * die unterzeichnende Person offen.
 */
const DELIVERY_WAIT_MS = 25_000;
const DELIVERY_POLL_MS = 400;

type Lieferstand = 'REQUESTED' | 'SENDING' | 'SENT' | 'UNCERTAIN' | 'FAILED';

async function waitForDelivery(
  tokenHash: string,
  requestId: string,
): Promise<'SENT' | 'UNCERTAIN' | 'FAILED'> {
  const deadline = Date.now() + DELIVERY_WAIT_MS;
  while (Date.now() < deadline) {
    const [row] = await withEmptyContext(
      (tx) => tx.$queryRaw<Array<{ status: Lieferstand | null }>>`
        SELECT app.poa_signing_code_status(${tokenHash}, ${requestId}::uuid)::text AS status`,
    );
    const status = row?.status;
    if (status === 'SENT' || status === 'UNCERTAIN' || status === 'FAILED') return status;
    await new Promise((resolve) => setTimeout(resolve, DELIVERY_POLL_MS));
  }
  return 'UNCERTAIN';
}

/**
 * Lässt den Worker einen Code versenden und wartet auf das Ergebnis. `SENT` heißt: Der Mailserver
 * hat die Nachricht angenommen. Bleibt das offen (Worker oder Redis gestört, Versand dauert),
 * ist das Ergebnis `UNCERTAIN`.
 */
export async function requestSigningCode(rawToken: string): Promise<SigningCodeResult> {
  const tokenHash = hashToken(rawToken);
  const [row] = await withEmptyContext(
    (tx) => tx.$queryRaw<
      Array<{ requestId: string | null; denied: string | null; waitSeconds: number | null }>
    >`
      SELECT request_id::text AS "requestId", denied, wait_seconds AS "waitSeconds"
        FROM app.poa_signing_request_code(${tokenHash})`,
  );
  if (!row) return { result: 'INVALID_LINK' };
  if (row.denied === 'WAIT') return { result: 'WAIT', seconds: row.waitSeconds ?? 0 };
  if (!row.requestId) return { result: 'LINK_LIMIT' };

  try {
    await setzeAnstoss('poaSigningCode');
  } catch (error) {
    log.error(
      { component: 'poa-sign', requestId: row.requestId, err: (error as Error).message },
      'poa-sign: Codeversand nicht an den Worker übergeben',
    );
    return { result: 'UNCERTAIN' };
  }
  return { result: await waitForDelivery(tokenHash, row.requestId) };
}

/**
 * Zählt die Eingabe und unterschreibt, wenn sie stimmt. Wirft, wenn der Abschluss scheitert;
 * die Vollmacht bleibt dann unverändert versendet.
 */
export async function signWithCode(input: {
  rawToken: string;
  code: string;
  consentAccepted: true;
  ip: string | null;
  userAgent: string | null;
}): Promise<boolean> {
  const tokenHash = hashToken(input.rawToken);
  const codeHash = hashToken(input.code);
  const [counted] = await withEmptyContext(
    (tx) => tx.$queryRaw<Array<{ poaId: string | null }>>`
      SELECT app.poa_signing_submit_code(${tokenHash}, ${codeHash})::text AS "poaId"`,
  );
  if (!counted?.poaId) return false;
  try {
    const [row] = await withEmptyContext(
      (tx) => tx.$queryRaw<Array<{ signed: boolean }>>`
        SELECT app.poa_signing_complete(
          ${tokenHash}, ${codeHash}, ${input.consentAccepted}, ${input.ip}::inet,
          ${input.userAgent}) AS signed`,
    );
    return row?.signed === true;
  } catch (error) {
    // F-05: der Kanzlei den Grund, ohne Daten der unterzeichnenden Person.
    log.error(
      {
        component: 'poa-sign',
        poaId: counted.poaId,
        errName: error instanceof Error ? error.name : typeof error,
        err: error instanceof Error ? error.message : String(error),
      },
      'poa-sign: Signatur nicht abgeschlossen',
    );
    throw error;
  }
}
