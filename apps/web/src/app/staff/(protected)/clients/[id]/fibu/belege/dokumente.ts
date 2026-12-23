import 'server-only';

// =============================================================================
// Dokumente der Konsole zu Referenzen aus fibu (F6, ADR 0016)
// Fachkatalog: FIBU-NACHWEIS-001 (Konsole, ungeprüfter Entwurf)
//
// fibu kennt Belege und abgeholte Dateien (Exporte) nur als Referenz
// (`DokumentReferenzSchema`: Dokument, Version, SHA-256); Titel, Ablage und
// Auslieferung gehören der Konsole (ADR 0001 §3.4). Die Seiten zeigen Titel und
// Download-Link deshalb nur für Dokumente, die die Konsole selbst an fibu
// gebunden hat: eine Zeile in `fibu_document_reference` desselben Tenants und
// Mandanten mit genau dieser Dokument- und Versions-ID, das Dokument nicht
// gelöscht. Eine Referenz ohne solche Bindung zeigt die Seite als „nicht in
// der Ablage“ – auch wenn die ID zu einem anderen Dokument des Mandanten
// gehört. Ausgeliefert wird über die bestehende Route
// `/api/staff/documents/<id>/download` (Mandantenzugriff, Audit).
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { escapeLikePattern } from '@taxtronik/db/like-pattern';
import { berlinDayEndUtc, berlinDayStartUtc } from '@/lib/fmt';

export interface KonsoleDokument {
  readonly id: string;
  readonly titel: string;
}

export interface DokumentReferenz {
  readonly dokumentId: string;
  readonly versionId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_REFERENZEN = 5000;

/** Schlüssel einer Referenz (Dokument und Version, klein geschrieben). */
export function referenzSchluessel(referenz: DokumentReferenz): string {
  return `${referenz.dokumentId.toLowerCase()}:${referenz.versionId.toLowerCase()}`;
}

/**
 * Dokumente der Konsole zu den Referenzen, gebunden an den Mandanten. Ergebnis
 * je `referenzSchluessel`; fehlende Einträge haben keine Bindung (oder sind
 * gelöscht).
 */
export async function dokumenteZuReferenzenTx(
  tx: TxClient,
  bezug: { readonly tenantId: string; readonly mandantId: string },
  referenzen: readonly DokumentReferenz[],
): Promise<Map<string, KonsoleDokument>> {
  const gesucht = new Set(
    referenzen
      .filter((r) => UUID.test(r.dokumentId) && UUID.test(r.versionId))
      .map(referenzSchluessel),
  );
  const dokumentIds = [...new Set([...gesucht].map((s) => s.split(':')[0]!))].slice(
    0,
    MAX_REFERENZEN,
  );
  if (dokumentIds.length === 0) return new Map();
  const bindungen = await tx.fibuDocumentReference.findMany({
    where: { tenantId: bezug.tenantId, clientId: bezug.mandantId, documentId: { in: dokumentIds } },
    select: {
      documentId: true,
      documentVersionId: true,
      document: { select: { id: true, title: true, deletedAt: true } },
    },
  });
  const ergebnis = new Map<string, KonsoleDokument>();
  for (const bindung of bindungen) {
    const schluessel = referenzSchluessel({
      dokumentId: bindung.documentId,
      versionId: bindung.documentVersionId,
    });
    if (!gesucht.has(schluessel) || bindung.document.deletedAt !== null) continue;
    ergebnis.set(schluessel, { id: bindung.document.id, titel: bindung.document.title });
  }
  return ergebnis;
}

/** Belege je Seite der Titelsuche; so viele nennt fibu je Seite von `belegeLesen`. */
const TITELSUCHE_JE_SEITE = 500;

export interface Titelsuche {
  readonly suche: string;
  /** Eingangstage in Berlin, je einschließlich. */
  readonly von?: string | undefined;
  readonly bis?: string | undefined;
  readonly seite: number;
}

export interface Titeltreffer {
  readonly treffer: ReadonlyArray<KonsoleDokument & { readonly angenommenAm: Date | null }>;
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

/**
 * Belege, die fibu angenommen hat, nach ihrem Titel in der Konsole. fibu kennt
 * keine Titel und kann nicht danach suchen. Nicht dabei sind Kontoauszüge,
 * gelöste Bindungen und gelöschte Dokumente.
 */
export async function belegeNachTitelTx(
  tx: TxClient,
  bezug: { readonly tenantId: string; readonly mandantId: string },
  filter: Titelsuche,
): Promise<Titeltreffer> {
  const von = filter.von === undefined ? null : berlinDayStartUtc(filter.von);
  const bis = filter.bis === undefined ? null : berlinDayEndUtc(filter.bis);
  const where = {
    tenantId: bezug.tenantId,
    clientId: bezug.mandantId,
    fibuSubject: 'BELEG',
    fibuBelegZweck: { in: ['FIBU_BELEG', 'TAXONE_EINGANG'] },
    fibuAngenommenAm: { not: null, ...(von ? { gte: von } : {}), ...(bis ? { lte: bis } : {}) },
    releasedAt: null,
    document: {
      deletedAt: null,
      title: { contains: escapeLikePattern(filter.suche), mode: 'insensitive' as const },
    },
  };
  const total = await tx.fibuDocumentReference.count({ where });
  const zeilen = await tx.fibuDocumentReference.findMany({
    where,
    select: { fibuAngenommenAm: true, document: { select: { id: true, title: true } } },
    orderBy: [{ fibuAngenommenAm: 'desc' }, { id: 'asc' }],
    skip: (filter.seite - 1) * TITELSUCHE_JE_SEITE,
    take: TITELSUCHE_JE_SEITE,
  });
  return {
    treffer: zeilen.map(({ document, fibuAngenommenAm }) => ({
      id: document.id,
      titel: document.title,
      angenommenAm: fibuAngenommenAm,
    })),
    page: filter.seite,
    pageSize: TITELSUCHE_JE_SEITE,
    total,
  };
}

/** Belegart in Kanzleisprache; der Dienst nennt den Dokumenttyp nur als Code. */
const BELEGARTEN: Readonly<Record<string, string>> = {
  PDF_OR_ZUGFERD: 'PDF',
  E_INVOICE_XML: 'E-Rechnung (XML)',
  IMAGE_OR_OTHER: 'Bild oder andere Datei',
  BANK_STATEMENT: 'Kontoauszug',
  TAXONE_INBOUND: 'Eingangsrechnung',
  TAXONE_ISSUED: 'Ausgangsrechnung',
};

export function belegartText(documentType: string): string {
  return BELEGARTEN[documentType] ?? 'Sonstiger Beleg';
}

/** Download über die Dokumentauslieferung der Konsole. */
export function dokumentDownloadHref(dokument: KonsoleDokument): string {
  return `/api/staff/documents/${encodeURIComponent(dokument.id)}/download`;
}

/** Detailseite des Dokuments in der Ablage der Konsole. */
export function dokumentHref(dokument: KonsoleDokument): string {
  return `/staff/documents/${encodeURIComponent(dokument.id)}`;
}
