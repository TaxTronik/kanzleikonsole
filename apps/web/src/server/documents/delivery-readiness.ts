import type { Prisma } from '@prisma/client';

/** DOC-UPLOAD-JOURNAL-001, DOC-VERSION-IMMUTABILITY-001: Nur eine finalisierte,
 * saubere neueste Version ist auslieferbar; nie auf einen älteren Stand fallen. */
export function isDocumentVersionReady(
  version: { scanStatus: string; scanCompletedAt: Date | null } | null | undefined,
): boolean {
  return version?.scanStatus === 'CLEAN' && version.scanCompletedAt != null;
}

/**
 * Welle 15: Für Leser, die dem Nutzer den Grund nennen (Textübernahme der
 * Subsumtion). `ready` ist genau isDocumentVersionReady; sonst läuft die
 * Prüfung noch (PENDING oder CLEAN ohne Abschluss) oder die Version wurde nicht
 * freigegeben (infiziert, Scannerfehler, jeder andere Status).
 */
export type DocumentVersionReadiness = 'ready' | 'scan_pending' | 'scan_rejected';

export function documentVersionReadiness(version: {
  scanStatus: string;
  scanCompletedAt: Date | null;
}): DocumentVersionReadiness {
  if (isDocumentVersionReady(version)) return 'ready';
  if (version.scanStatus === 'PENDING' || version.scanStatus === 'CLEAN') return 'scan_pending';
  return 'scan_rejected';
}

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
