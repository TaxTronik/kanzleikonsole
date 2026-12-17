// =============================================================================
// Nachgelagerte Journalisierung eines bereits geschriebenen Objekts
// (Fachkatalog: DOC-UPLOAD-JOURNAL-001).
//
// Die Logik liegt gemeinsam fuer Web und Worker in
// @taxtronik/db/storage-intent (`compensateStorageCommit`): Upsert ins
// Storage-Orphan-Journal statt Sofort-Delete, bei Journalfehler ein
// vollstaendiges, secret-freies Betriebslog (LOG_ONLY). Upload-Pfade nutzen sie
// nur noch als Rueckfallebene, wenn die Speicherabsicht nicht mehr offen ist;
// direkt nutzen sie die Inbox-Pfade, die gespeicherte Staging-Objekte nach
// Annahme oder Verwerfen zur verzoegerten Loeschung vormerken.
// =============================================================================

import type { CommitDocumentResult } from '@taxtronik/storage';
import {
  compensateStorageCommit as compensateInJournal,
  type StorageCompensationDisposition,
} from '@taxtronik/db/storage-intent';
import { prismaOwner } from '@/server/db/prisma-owner';
import { log } from '@/server/logger';

export type { StorageCompensationDisposition };

export async function compensateStorageCommit(input: {
  tenantId: string;
  source: string;
  commit: CommitDocumentResult;
  cause: unknown;
}): Promise<StorageCompensationDisposition> {
  return compensateInJournal({ owner: prismaOwner, log }, input);
}
