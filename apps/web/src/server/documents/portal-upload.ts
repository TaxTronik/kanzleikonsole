// =============================================================================
// Uploads aus dem Portal.
//
// Fachkatalog: DOC-UPLOAD-JOURNAL-001, DOC-OBJECT-LOCK-001, ACCESS-TENANT-RLS-001
//
//   1. check('pre')   fachliche Vorprüfung: vorhersehbare Ablehnungen erzeugen kein Objekt
//   2. prepare        Bytes lesen, Größe, SHA-256, Schlüssel am Ziel
//   3. store          in den Eingang legen; am Ziel steht noch nichts
//   4. check('post')  dieselbe Prüfung erneut, danach die Zeile als PENDING mit dem Ort,
//      + eintragen    an dem die Datei liegen wird
//
// Danach prüft der Worker sie auf Viren, legt sie mit ihrer Frist am Ziel ab und trägt das
// Ergebnis ein (upload-abschluss). Ergebnis, Fassung im Speicher, Sperre und Frist darf das
// Portal nicht setzen; ClamAV erreicht es nicht. Bricht es nach 3 ab, räumt derselbe Lauf den
// Eingang.
// =============================================================================

import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { ANGELEGTES_DOKUMENT_SELECT, inPhase } from '@taxtronik/db/journaled-upload';
import {
  legeInEingang,
  prepareBytesCommitWithTier,
  type PreparedBytesCommit,
} from '@taxtronik/storage';
import { prismaBytes } from '@/server/db/prisma-bytes';
import type { JournaledUploadStorage } from '@/server/documents/journaled-upload';
import { kickJob } from '@/server/mail/kick';

export interface PortalUploadOptions<TChecked, TResult> {
  tenantId: string;
  /** Transaktion im Kontext des Kontakts oder Gasts. */
  runTx: <T>(fn: (tx: TxClient) => Promise<T>) => Promise<T>;
  check: (tx: TxClient, phase: 'pre' | 'post', pre?: TChecked) => Promise<TChecked>;
  readBytes: (checked: TChecked) => Promise<Buffer>;
  storage: Omit<JournaledUploadStorage, 'skipScan'>;
  /** Vor dem Ablegen (Dateityp, Seitenzahl). */
  afterPrepare?: (input: { prepared: PreparedBytesCommit; bytes: Buffer }) => void | Promise<void>;
  /** Legt die Zeile an. Frist und Sperre in `prepared` trägt erst der Worker ein. */
  eintragen: (
    tx: TxClient,
    input: { prepared: PreparedBytesCommit; checked: TChecked },
  ) => Promise<TResult>;
}

/** Fehler tragen wie beim Kanzlei-Upload ihre Phase (`JournaledUploadError`). */
export async function runPortalUpload<TChecked, TResult>(
  options: PortalUploadOptions<TChecked, TResult>,
): Promise<TResult> {
  const { check, runTx, tenantId } = options;
  const pre = await inPhase('check', () => runTx((tx) => check(tx, 'pre')));
  const { bytes, prepared } = await inPhase('prepare', async () => {
    const bytes = await options.readBytes(pre);
    const prepared = await prepareBytesCommitWithTier({
      ...options.storage,
      fileData: bytes,
      tenantId,
      skipScan: true,
    });
    await options.afterPrepare?.({ prepared, bytes });
    return { bytes, prepared };
  });
  await inPhase('store', () => legeInEingang({ fileData: bytes, prepared }));
  const result = await inPhase('commit', () =>
    runTx(async (tx) => {
      const checked = await check(tx, 'post', pre);
      return options.eintragen(tx, { prepared, checked });
    }),
  );
  kickJob('uploadAbschluss');
  return result;
}

/** Fassungen je Dokument; mehr nimmt die Datenbank vom Portal nicht an (20261231620000). */
export const PORTAL_MAX_FASSUNGEN = 100;

interface UngepruefteFassung {
  prepared: PreparedBytesCommit;
  mimeType: string;
  createdById: string;
}

/** Folgefassung, PENDING. */
export async function createUncheckedVersionTx(
  tx: TxClient,
  input: UngepruefteFassung & { documentId: string; versionNo: number },
): Promise<{ id: string }> {
  const { prepared } = input;
  return tx.documentVersion.create({
    data: {
      documentId: input.documentId,
      versionNo: input.versionNo,
      storageBucket: prepared.targetBucket,
      storageKey: prepared.targetKey,
      sha256: prismaBytes(prepared.sha256),
      sizeBytes: prepared.sizeBytes,
      mimeType: input.mimeType,
      createdById: input.createdById,
    },
    select: { id: true },
  });
}

/** Dokument mit erster Fassung, PENDING. Der Typ des Dokuments ist der seiner ersten Fassung. */
export async function createUncheckedDocumentTx(
  tx: TxClient,
  input: UngepruefteFassung & {
    documentData: Omit<Prisma.DocumentUncheckedCreateInput, 'mimeType' | 'retentionUntil'>;
  },
): Promise<{ documentId: string; versionId: string }> {
  const document = await tx.document.create({
    data: { ...input.documentData, mimeType: input.mimeType },
    select: ANGELEGTES_DOKUMENT_SELECT,
  });
  const version = await createUncheckedVersionTx(tx, {
    ...input,
    documentId: document.id,
    versionNo: 1,
  });
  return { documentId: document.id, versionId: version.id };
}
