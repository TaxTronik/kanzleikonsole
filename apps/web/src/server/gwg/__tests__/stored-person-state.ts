// Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001
import type { PrismaClient } from '@taxtronik/db';
import { identitySubjectSourceOf } from '../identity-document-validation';
import { resolveIdentitySubject } from '../identity-subject';

/** Personenstand, den eine eben geladene Seite beim Bestätigen des Ausweises mitsendet. */
export async function storedPersonState(
  db: Pick<PrismaClient, 'gwgCheck'>,
  checkId: string,
  subjectKey: string,
): Promise<string | undefined> {
  const check = await db.gwgCheck.findUniqueOrThrow({
    where: { id: checkId },
    select: { client: true, beneficialOwners: true, representatives: true },
  });
  return resolveIdentitySubject(identitySubjectSourceOf(check), subjectKey)?.personState;
}
