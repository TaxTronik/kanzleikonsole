// =============================================================================
// Nachgelagerte Journalisierung eines bereits geschriebenen Objekts
// (Fachkatalog: DOC-UPLOAD-JOURNAL-001).
//
// Die Logik liegt gemeinsam fuer Web und Worker in
// @taxtronik/db/storage-intent (`compensateStorageCommit`): Upsert ins
// Storage-Orphan-Journal statt Sofort-Delete, bei Journalfehler ein
// vollstaendiges, secret-freies Betriebslog (LOG_ONLY). Upload-Pfade nutzen sie
// nur noch als Rueckfallebene, wenn die Speicherabsicht nicht mehr offen ist;
// direkt nutzt sie die Annahme aus der Mandantenpost, die das gespeicherte
// Staging-Objekt danach zur verzoegerten Loeschung vormerkt.
// =============================================================================

import {
  compensateStorageCommit as compensateInJournal,
  type StorageCompensationDisposition,
  type StorageCompensationInput,
} from '@taxtronik/db/storage-intent';
import { withSystemContext } from '@taxtronik/db/tenant-context';
import { log } from '@/server/logger';

export type { StorageCompensationDisposition };

export async function compensateStorageCommit(
  input: StorageCompensationInput,
): Promise<StorageCompensationDisposition> {
  return compensateInJournal({ transaction: withSystemContext, log }, input);
}
