import type { Prisma } from '@prisma/client';
import { isDocumentVersionReady } from '@taxtronik/db/document-version-ready';

export {
  documentVersionReadiness,
  isDocumentVersionReady,
  type DocumentVersionReadiness,
} from '@taxtronik/db/document-version-ready';

/** Felder, aus denen `portalAbruf` liest; für Listen, die ein Dokument verlinken. */
export const PORTAL_ABRUF_SELECT = {
  id: true,
  title: true,
  clientId: true,
  deletedAt: true,
  sharedWithClientAt: true,
  requiresPayrollAccess: true,
  versions: {
    orderBy: { versionNo: 'desc' },
    take: 1,
    select: { scanStatus: true, scanCompletedAt: true },
  },
} as const satisfies Prisma.DocumentSelect;

export type PortalAbruf = 'abrufbar' | 'nicht_freigegeben' | 'gesperrt';

/**
 * DOC-PORTAL-SHARING-001: dieselben Bedingungen wie der Portal-Download, damit
 * eine Seite nur verlinkt, was die Route ausliefert. Entschieden wird allein
 * dort; hier hängt nur die Anzeige daran.
 */
export function portalAbruf(
  document: Prisma.DocumentGetPayload<{ select: typeof PORTAL_ABRUF_SELECT }>,
  clientId: string,
): PortalAbruf {
  if (
    document.clientId !== clientId ||
    document.deletedAt ||
    document.requiresPayrollAccess ||
    !isDocumentVersionReady(document.versions[0])
  )
    return 'gesperrt';
  return document.sharedWithClientAt ? 'abrufbar' : 'nicht_freigegeben';
}
