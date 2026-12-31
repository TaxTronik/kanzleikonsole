// Fachkatalog: REQ-LIFECYCLE-001, DOC-UPLOAD-JOURNAL-001, TENANT-DISPLAY-NAME-001
//
// Besteht eine Datei der Antwort die Virenprüfung nicht, bleibt die Anforderung beantwortet:
// Ob die Datei neu gebraucht wird, entscheidet die Kanzlei. Bis dahin sagt das Portal dem
// Mandanten auf der Seite der Anforderung und in der Übersicht, dass sie nicht ankam.
import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { documentVersionReadiness, NEUESTE_FASSUNG } from '@taxtronik/db/document-version-ready';

/** Prisma-Auswahl der letzten Nachricht für `fileRejected`. */
export const LAST_MESSAGE = {
  orderBy: { createdAt: 'desc' },
  take: 1,
  select: { createdAt: true, document: { select: { versions: NEUESTE_FASSUNG } } },
} as const;

/** Prisma-Auswahl des Formulars der Anforderung für `fileRejected`. */
export const FORM_FILES = {
  submittedAt: true,
  answers: true,
  uploadDocuments: { where: { deletedAt: null }, select: { id: true, versions: NEUESTE_FASSUNG } },
} as const;

const ABGEWIESEN = {
  scanStatus: { notIn: ['PENDING', 'CLEAN'] },
} satisfies Prisma.DocumentVersionWhereInput;

const EINE_ABGEWIESEN = {
  versions: { some: ABGEWIESEN },
} satisfies Prisma.DocumentWhereInput;

/**
 * Ob es zu dem Mandanten überhaupt eine abgewiesene Datei gibt. Meist nicht; dann entfällt die
 * Suche mit MAYBE_REJECTED, deren Planung über die Portalsichten rund 15 ms dauert.
 */
export async function hasRejectedFileTx(tx: TxClient, clientId: string): Promise<boolean> {
  const version = await tx.documentVersion.findFirst({
    where: { ...ABGEWIESEN, document: { clientId } },
    select: { id: true },
  });
  return version !== null;
}

/** Vorauswahl: Irgendeine Datei der Anforderung wurde abgewiesen; es entscheidet `fileRejected`. */
export const MAYBE_REJECTED = {
  OR: [
    { responses: { some: { document: EINE_ABGEWIESEN } } },
    { formSubmission: { uploadDocuments: { some: EINE_ABGEWIESEN } } },
  ],
} satisfies Prisma.RequestWhereInput;

type AnswerFile = { versions: Parameters<typeof documentVersionReadiness>[0][] };
type Message = { createdAt: Date; document: AnswerFile | null };
type Form = {
  submittedAt: Date | null;
  answers: unknown;
  uploadDocuments: Array<AnswerFile & { id: string }>;
};

/** Dateien der Abgabe; ein im Entwurf gelöstes Dokument bleibt sonst am Formular stehen. */
function submittedFiles(form: Form): AnswerFile[] {
  // Das Portal schreibt die Antworten; auch in fremder Form ergeben sie hier eine Liste.
  const answers = Object.values<unknown>(Object(form.answers));
  return form.uploadDocuments.filter(({ id }) =>
    answers.some((a) => a instanceof Object && 'documentId' in a && a.documentId === id),
  );
}

/**
 * Es zählt die letzte Nachricht und die Abgabe des Formulars, solange danach keine Nachricht kam:
 * Nach dem Wiederöffnen beantwortet eine Nachricht die Anforderung, das Formular bleibt abgegeben.
 */
export function fileRejected(message: Message | undefined, form: Form | null): boolean {
  const files = message?.document ? [message.document] : [];
  if (form?.submittedAt && !(message && message.createdAt > form.submittedAt)) {
    files.push(...submittedFiles(form));
  }
  return files.some(
    ({ versions: [version] }) =>
      version !== undefined && documentVersionReadiness(version) === 'scan_rejected',
  );
}

export const fileRejectedText = (instanzName: string) =>
  `Ihre Datei wurde abgewiesen und liegt nicht vor. ${instanzName} ist informiert und meldet sich bei Ihnen, falls die Datei noch einmal gebraucht wird.`;
