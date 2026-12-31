import type { TxClient } from '@taxtronik/db';
import type { PreparedBytesCommit } from '@taxtronik/storage';
import {
  identityViewsNeedPageCheck,
  type IdentitySource,
  type IdentityViewSelection,
} from '@/server/gwg/identity-source';

// =============================================================================
// Dateien der GwG-Selbstauskunft (GWG-SELF-ONBOARDING-001, DOC-UPLOAD-JOURNAL-001)
//
// Alle Aufrufe laufen in `withGwgInviteContext`. Ob eine Kennung zur offenen Einladung des
// Tokens gehört, prüft die Datenbank; Kanzlei, Mandant, Klassifikation, Bucket und Ordner legt
// sie fest. Ein Upload steht ungeprüft, bis der Worker ihn abgelegt hat; auch das Löschen
// verworfener Dateien ist seine Sache.
// =============================================================================

export interface GuestUpload {
  documentId: string;
  versionId: string;
}

/** Trägt den Upload ungeprüft ein. `null`, wenn die Einladung nicht mehr offen ist. */
export async function createGuestUploadTx(
  tx: TxClient,
  input: {
    fileName: string;
    mimeType: string;
    /** Vom Browser gemeldeter Dateityp, nur fürs Protokoll. */
    reportedMimeType: string;
    kind: 'ID_DOCUMENT' | 'EXTRA';
    /** Person, deren Ordner die Datei aufnimmt; ohne sie der Ordner „GwG“. */
    personName: string | null;
    prepared: PreparedBytesCommit;
    /** P-13: beim Upload ermittelte Seitenzahl einer PDF-Ausweisquelle. */
    pdfPageCount: number | null;
  },
): Promise<GuestUpload | null> {
  const { prepared } = input;
  const [row] = await tx.$queryRaw<Array<{ upload: GuestUpload | null }>>`
    SELECT app.gwg_guest_upload(
      ${input.fileName}::text,
      ${input.mimeType}::text,
      ${input.reportedMimeType}::text,
      ${input.kind}::text,
      ${input.personName}::text,
      ${prepared.targetKey}::text,
      ${prepared.sha256}::bytea,
      ${prepared.sizeBytes}::bigint,
      ${input.pdfPageCount}::integer
    ) AS upload`;
  return row?.upload ?? null;
}

/**
 * Entfernt den Upload; die Datei löscht der Worker. `GONE`: schon verworfen. `BLOCKED`: bereits
 * zugeordnet. `CLOSED`: Einladung nicht mehr offen.
 */
export async function discardGuestUploadTx(
  tx: TxClient,
  documentId: string,
): Promise<'DISCARDED' | 'GONE' | 'BLOCKED' | 'CLOSED'> {
  const [row] = await tx.$queryRaw<
    Array<{ outcome: 'DISCARDED' | 'GONE' | 'BLOCKED' | 'CLOSED' }>
  >`SELECT app.gwg_guest_discard(${documentId}::uuid) AS outcome`;
  return row!.outcome;
}

interface GuestIdentitySource {
  documentId: string;
  title: string;
  mimeType: string;
  versionId: string;
  bucket: string;
  key: string;
  storageVersionId: string;
  sha256: string;
  sizeBytes: string;
  pdfPageCount: number | null;
}

/**
 * Ausweisdatei, die zum Formular gehört. Zur Ansicht (`view`) schreibt die Datenbank den Abruf ins
 * Protokoll und prüft, ob der gebundene Stand noch gilt.
 */
export async function loadGuestIdentitySourceTx(
  tx: TxClient,
  input: { documentId: string; view: boolean },
): Promise<IdentitySource | null> {
  const [row] = await tx.$queryRaw<Array<{ source: GuestIdentitySource | null }>>`
    SELECT app.gwg_guest_identity_source(${input.documentId}::uuid, ${input.view}) AS source`;
  const source = row?.source;
  if (!source) return null;
  return {
    documentId: source.documentId,
    title: source.title,
    mimeType: source.mimeType,
    version: {
      id: source.versionId,
      storageBucket: source.bucket,
      storageKey: source.key,
      storageVersionId: source.storageVersionId,
      sha256: Buffer.from(source.sha256, 'hex'),
      sizeBytes: BigInt(source.sizeBytes),
      pdfPageCount: source.pdfPageCount,
    },
  };
}

/** Quellen der Auswahl, deren Ansichten eine Seitenprüfung brauchen (P-13). */
export async function loadGuestSourcesForPageCheckTx(
  tx: TxClient,
  selections: readonly IdentityViewSelection[],
): Promise<Array<{ source: IdentitySource | null; views: unknown }>> {
  const candidates = [];
  for (const { documentId, views } of selections) {
    if (!identityViewsNeedPageCheck(views)) continue;
    candidates.push({
      source: await loadGuestIdentitySourceTx(tx, { documentId, view: false }),
      views,
    });
  }
  return candidates;
}
