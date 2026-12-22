// =============================================================================
// Sperren für den Ordnerbaum der Dokumentenablage.
//
// Zyklusprüfung und Umhängen lesen mehrere Ordner und schreiben danach. Liefen
// zwei Änderungen gleichzeitig, sah jede den Baum vor der anderen: A nach B1 und
// B nach A1 ergaben einen Zyklus, und ein Ordner, der gerade in den gelöschten
// Zielordner wanderte, ging über den Fremdschlüssel (ON DELETE CASCADE) samt
// Unterordnern verloren. Deshalb:
//
//   • Jede Änderung am Baum nimmt zuerst dieselbe Sperre je Kanzlei, vor den
//     Zeilensperren und vor dem Audit-Lock, und liest erst danach.
//   • Das Löschen sperrt zusätzlich die Ordnerzeile (lockFolderRows). Wer ohne
//     Baumsperre auf den Ordner verweist (Upload, GwG-Ablage), hält sie über den
//     Fremdschlüssel per KEY SHARE; das Löschen wartet auf ihn und sieht seinen
//     Eintrag dann beim Umhängen.
// =============================================================================

import type { TxClient } from '@taxtronik/db';

/** Serialisiert Änderungen am Ordnerbaum einer Kanzlei bis zum Ende der Transaktion. */
export async function lockFolderTreeTx(tx: TxClient, tenantId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'document-folders:' + tenantId}::text, 0))`;
}

/**
 * Zielordner eines Uploads, wenn er im selben Bereich wie das Dokument liegt
 * (derselbe Mandant bzw. kanzleiintern), sonst null. Hält den Ordner bis zum
 * Commit; ein gerade gelöschter Ordner gilt nach dem Warten als nicht vorhanden.
 */
export async function lockUploadFolderTx(
  tx: TxClient,
  input: { tenantId: string; folderId: string; clientId: string | null },
): Promise<string | null> {
  const [folder] = await tx.$queryRaw<Array<{ clientId: string | null }>>`
    SELECT client_id AS "clientId"
      FROM document_folder
     WHERE tenant_id = ${input.tenantId}::uuid
       AND id = ${input.folderId}::uuid
       FOR KEY SHARE
  `;
  return folder && folder.clientId === input.clientId ? input.folderId : null;
}
