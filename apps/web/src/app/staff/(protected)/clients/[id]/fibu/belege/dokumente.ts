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
// gelöscht. Dateien, die fibu selbst ausstellt (Ausgangsrechnungen), liegen nach
// der Abholung unter einer Dokument-ID der Konsole; fibu nennt für sie eine eigene
// Dokument-ID und als Version die Abhol-ID (`fibuAbholungId`). Eine Referenz ohne solche Bindung zeigt die Seite als „nicht in
// der Ablage“ – auch wenn die ID zu einem anderen Dokument des Mandanten
// gehört. Ausgeliefert wird über die bestehende Route
// `/api/staff/documents/<id>/download` (Mandantenzugriff, Audit).
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { containsIgnoringCase } from '@taxtronik/db/like-pattern';
import { berlinDayEndUtc, berlinDayStartUtc } from '@/lib/fmt';
import type { Bindungszeile } from '@/server/fibu/pruefer-konsole';

export interface KonsoleDokument {
  readonly id: string;
  readonly titel: string;
}

/** Dokument mit der Version der Konsole, die an die Referenz gebunden ist. */
export interface GebundenesDokument extends KonsoleDokument {
  readonly versionId: string;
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
 * Ordnet Bindungen den Referenzen zu, die fibu nennt: nach Dokument und Version der
 * Konsole oder nach der Abhol-ID. Ergebnis je `referenzSchluessel`; Referenzen ohne
 * Bindung fehlen.
 */
export async function dokumenteJeReferenz(
  referenzen: readonly DokumentReferenz[],
  bindungen: (dokumentIds: string[], abholungIds: string[]) => Promise<readonly Bindungszeile[]>,
): Promise<Map<string, GebundenesDokument>> {
  const gesucht = new Set(
    referenzen
      .filter((r) => UUID.test(r.dokumentId) && UUID.test(r.versionId))
      .map(referenzSchluessel),
  );
  if (gesucht.size === 0) return new Map();
  const teile = [...gesucht].slice(0, MAX_REFERENZEN).map((s) => s.split(':') as [string, string]);
  const nachAbholung = new Map(teile.map(([dokumentId, versionId]) => [versionId, dokumentId]));
  const zeilen = await bindungen(
    [...new Set(teile.map(([dokumentId]) => dokumentId))],
    [...nachAbholung.keys()],
  );
  const ergebnis = new Map<string, GebundenesDokument>();
  for (const { dokumentId, versionId, abholungId, titel } of zeilen) {
    const abholung = abholungId?.toLowerCase();
    const kandidaten = [
      { dokumentId, versionId },
      ...(abholung ? [{ dokumentId: nachAbholung.get(abholung) ?? '', versionId: abholung }] : []),
    ];
    for (const schluessel of kandidaten.map(referenzSchluessel)) {
      if (gesucht.has(schluessel)) ergebnis.set(schluessel, { id: dokumentId, titel, versionId });
    }
  }
  return ergebnis;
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
): Promise<Map<string, GebundenesDokument>> {
  return dokumenteJeReferenz(referenzen, async (dokumentIds, abholungIds) => {
    const bindungen = await tx.fibuDocumentReference.findMany({
      where: {
        tenantId: bezug.tenantId,
        clientId: bezug.mandantId,
        OR: [{ documentId: { in: dokumentIds } }, { fibuAbholungId: { in: abholungIds } }],
        // Als Bedingung, nicht erst am Ergebnis: Ein Dokument, das die RLS dem Konto nicht
        // zeigt (Lohnunterlagen), ließe sonst die ganze Abfrage scheitern.
        document: { deletedAt: null },
      },
      select: {
        documentId: true,
        documentVersionId: true,
        fibuAbholungId: true,
        document: { select: { id: true, title: true } },
      },
    });
    return bindungen.map((bindung) => ({
      dokumentId: bindung.document.id,
      versionId: bindung.documentVersionId,
      abholungId: bindung.fibuAbholungId,
      titel: bindung.document.title,
    }));
  });
}

/**
 * Dokument zu einer Kennung, die fibu ohne Version nennt (Ursprungsbeleg eines
 * Anlageguts); `null` ohne Bindung an diesen Mandanten oder nach dem Löschen.
 */
export async function dokumentZurIdTx(
  tx: TxClient,
  bezug: { readonly tenantId: string; readonly mandantId: string },
  dokumentId: string,
): Promise<KonsoleDokument | null> {
  if (!UUID.test(dokumentId)) return null;
  const bindung = await tx.fibuDocumentReference.findFirst({
    where: {
      tenantId: bezug.tenantId,
      clientId: bezug.mandantId,
      documentId: dokumentId,
      document: { deletedAt: null },
    },
    select: { document: { select: { id: true, title: true } } },
  });
  return bindung === null ? null : { id: bindung.document.id, titel: bindung.document.title };
}

/** Belege je Seite der Titelsuche; so viele nennt fibu je Seite von `belegeLesen`. */
const TITELSUCHE_JE_SEITE = 500;

export interface Titelsuche {
  readonly suche: string;
  /** Tage in Berlin, an denen die Konsole die Übernahme vermerkt hat, je einschließlich. */
  readonly von?: string | undefined;
  readonly bis?: string | undefined;
  readonly seite: number;
  /**
   * Auch abgeholte Ausgangsrechnungen. Zum Zuordnen taugen sie so nicht: Die
   * Konsole kennt die Dokument-ID nicht, unter der fibu sie führt.
   */
  readonly mitAusgangsrechnungen?: boolean;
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
  const eingereicht = {
    fibuSubject: 'BELEG',
    fibuBelegZweck: { in: ['FIBU_BELEG', 'TAXONE_EINGANG'] },
  };
  const where = {
    tenantId: bezug.tenantId,
    clientId: bezug.mandantId,
    ...(filter.mitAusgangsrechnungen
      ? { OR: [eingereicht, { fibuSubject: 'ABHOLUNG', fibuBezugArt: 'BELEG' }] }
      : eingereicht),
    fibuAngenommenAm: { not: null, ...(von ? { gte: von } : {}), ...(bis ? { lte: bis } : {}) },
    releasedAt: null,
    document: {
      deletedAt: null,
      title: containsIgnoringCase(filter.suche),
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

/** Download über die Dokumentauslieferung der Konsole. */
export function dokumentDownloadHref(dokument: KonsoleDokument): string {
  return `/api/staff/documents/${encodeURIComponent(dokument.id)}/download`;
}

/** Detailseite des Dokuments in der Ablage der Konsole. */
export function dokumentHref(dokument: KonsoleDokument): string {
  return `/staff/documents/${encodeURIComponent(dokument.id)}`;
}
