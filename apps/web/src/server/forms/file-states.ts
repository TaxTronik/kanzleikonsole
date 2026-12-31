import type { TxClient } from '@taxtronik/db';
import {
  documentVersionReadiness,
  type DocumentVersionReadiness,
} from '@taxtronik/db/document-version-ready';

/**
 * Stand der Virenprüfung je Dokument, das zu einem Formular hochgeladen wurde. Die Kanzlei nennt
 * nur die angezeigten: Wie viele ein Kontakt hochlädt, begrenzt niemand.
 */
export async function formFileStatesTx(
  tx: TxClient,
  submissionId: string,
  documentIds?: string[],
): Promise<Record<string, DocumentVersionReadiness>> {
  const documents = await tx.document.findMany({
    where: {
      formSubmissionId: submissionId,
      deletedAt: null,
      ...(documentIds && { id: { in: documentIds } }),
    },
    select: {
      id: true,
      versions: {
        orderBy: { versionNo: 'desc' },
        take: 1,
        select: { scanStatus: true, scanCompletedAt: true },
      },
    },
  });
  return Object.fromEntries(
    documents.flatMap(({ id, versions }) =>
      versions.map((version) => [id, documentVersionReadiness(version)]),
    ),
  );
}
