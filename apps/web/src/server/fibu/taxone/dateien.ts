import 'server-only';

// =============================================================================
// Dateien der taxone-Routen im Portal (F6, ADR 0016 Punkt 4).
// Fachkatalog: FIBU-PORTAL-001; im Dienst FIBU-INVOICE-OUT-001
//
// Zwei Quellen, eine Regel: Bytes, die die Konsole hat, liefert nur die
// Dokumentauslieferung der Konsole (server/documents/delivery.ts: Mandant,
// Freigabe im Portal, Scan-Stand, SHA-256 beim Streamen, Abrufnachweis);
// Bytes, die nur fibu hat, holt `fibuRouteDatei` (Länge und SHA-256 geprüft)
// und `fibuDateiAntwort` gibt sie mit den Kopfzeilen aus
// server/fibu/routenabruf.ts aus (Content-Disposition, nosniff, no-store).
//
//   Belegdateien (PDF, XML, XRechnung)  erst fibu; antwortet fibu mit 404,
//     weil die Abholung bestätigt und der Inhalt dort entfernt ist (fibu
//     packages/service/src/taxone/ablage.ts, `abholungsAblage.lesen`), dann
//     das abgeholte Dokument der Konsole (`fibu_document_reference`, Art
//     ABHOLUNG, Bezug BELEG, Ablageklasse passend zur Art).
//   Eingangsdateien  hat nur die Konsole (Upload der Mandantin). fibu kennt
//     Name und SHA-256 (`portalEingangLesen`, `InboundFileInfo`); die Konsole
//     liefert ihr Dokument mit genau diesem SHA-256 (gleiche Bytes).
//   Leistungsnachweis, Designvorschau, Logo  entstehen bzw. liegen in fibu.
// =============================================================================

import { NextResponse, type NextRequest } from 'next/server';
import type { FibuDatei } from '@taxtronik/fibu-client';
import type { ABHOLUNG_KLASSEN } from '@taxtronik/fibu-contract';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import {
  documentDownloadResponse,
  loadDocumentDelivery,
  type DocumentDeliverySource,
} from '@/server/documents/delivery';
import { loadDocumentPreview } from '@/server/storage/document-preview';
import { storageFailureResponse } from '@/server/storage/storage-failure';
import { prismaBytes } from '@/server/db/prisma-bytes';
import { checkPortalReadLimit } from '@/server/rate-limit';
import { FIBU_ROUTE_KOPF } from '../routenabruf';
import type { FibuPortalRoute } from '../portal-route';

type AbholungKlasse = (typeof ABHOLUNG_KLASSEN)[number];

const SANDBOX = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

/** Dateiname für Content-Disposition: ASCII und vollständig nach RFC 5987. */
function disposition(art: 'inline' | 'attachment', dateiname: string): string {
  const ascii = dateiname.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${art}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(dateiname)}`;
}

export interface DateiAusgabe {
  art: 'inline' | 'attachment';
  /** Content-Type statt des Kopfs von fibu (z. B. Text statt fremdem Typ). */
  typ?: string;
  /** Zusätzlich: Sandbox (alles außer PDF). */
  sandbox?: boolean;
}

/** HTTP-Antwort für eine Datei aus fibu (Kopf und geprüfte Bytes). */
export function fibuDateiAntwort(datei: FibuDatei, ausgabe: DateiAusgabe): Response {
  const typ = ausgabe.typ ?? datei.kopf.mime;
  return new Response(new Uint8Array(datei.bytes), {
    headers: {
      'Content-Type': typ,
      'Content-Disposition': disposition(ausgabe.art, datei.kopf.dateiname),
      'Content-Length': String(datei.bytes.byteLength),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(ausgabe.sandbox ? { 'Content-Security-Policy': SANDBOX } : {}),
    },
  });
}

/** Tabelle (CSV) als Download. */
export function csvAntwort(text: string, dateiname: string): Response {
  return new Response(text, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': disposition('attachment', dateiname),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/**
 * Leselimit des Portals vor jedem Abruf (wie die Dokumentauslieferung und der
 * Quellstand, route-access.ts): 429 mit `retry-after` oder `null`.
 */
export async function leselimitAntwort(route: FibuPortalRoute): Promise<Response | null> {
  const limit = await checkPortalReadLimit(route.session.user.contactId);
  if (limit.ok) return null;
  return NextResponse.json(
    {
      error: 'rate_limited',
      message: 'Zu viele Abrufe in kurzer Zeit. Bitte versuchen Sie es später erneut.',
      retryAfter: limit.retryAfter,
    },
    {
      status: 429,
      headers: { ...FIBU_ROUTE_KOPF, 'retry-after': String(limit.retryAfter) },
    },
  );
}

function portalKontext(route: FibuPortalRoute) {
  const { tenantId, contactId } = route.session.user;
  return { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' as const };
}

/** Ablageklassen der Konsole je Art einer Belegdatei (Vertrag ABHOLUNG_KLASSEN). */
export const BELEGDATEI_KLASSEN: Readonly<Record<'pdf' | 'xml' | 'xrechnung', AbholungKlasse[]>> = {
  pdf: ['RECHNUNG_AUSGANG', 'RECHNUNG_STORNO', 'ANGEBOT'],
  xml: ['E_RECHNUNG_XML'],
  xrechnung: ['XRECHNUNG'],
};

/** Abgeholtes Dokument der Konsole zu einer Belegdatei oder `null`. */
export async function abgeholteBelegdatei(
  route: FibuPortalRoute,
  belegId: string,
  art: 'pdf' | 'xml' | 'xrechnung',
): Promise<string | null> {
  const kontext = portalKontext(route);
  const referenz = await withTenantContext(kontext, (tx) =>
    tx.fibuDocumentReference.findFirst({
      where: {
        tenantId: kontext.tenantId,
        clientId: route.mandantId,
        fibuSubject: 'ABHOLUNG',
        fibuBezugArt: 'BELEG',
        fibuBezugId: belegId,
        fibuAblageklasse: { in: BELEGDATEI_KLASSEN[art] },
        releasedAt: null,
      },
      orderBy: { createdAt: 'desc' },
      select: { documentId: true },
    }),
  );
  return referenz?.documentId ?? null;
}

/** Dokument der Mandantin mit genau diesen Bytes (SHA-256) oder `null`. */
export async function eingangsdokument(
  route: FibuPortalRoute,
  sha256Hex: string,
): Promise<string | null> {
  if (!/^[0-9a-f]{64}$/.test(sha256Hex)) return null;
  const kontext = portalKontext(route);
  const version = await withTenantContext(kontext, (tx) =>
    tx.documentVersion.findFirst({
      where: {
        sha256: prismaBytes(Buffer.from(sha256Hex, 'hex')),
        document: {
          tenantId: kontext.tenantId,
          clientId: route.mandantId,
          deletedAt: null,
          sharedWithClientAt: { not: null },
        },
      },
      orderBy: { createdAt: 'desc' },
      select: { documentId: true },
    }),
  );
  return version?.documentId ?? null;
}

/**
 * Lädt ein Dokument der Mandantin über die Dokumentauslieferung (Mandant,
 * Freigabe im Portal, Scan-Stand, Abrufnachweis) und prüft, dass seine
 * aktuelle Fassung die erwarteten Bytes hat (falls angegeben).
 */
export async function konsoleDokument(
  route: FibuPortalRoute,
  request: NextRequest,
  dokumentId: string,
  sha256Hex?: string,
): Promise<DocumentDeliverySource | null> {
  const kontext = portalKontext(route);
  const dokument = await loadDocumentDelivery({
    tenantId: kontext.tenantId,
    actorId: kontext.actorId,
    actorType: 'CLIENT_CONTACT',
    documentId: dokumentId,
    action: 'document.download',
    request,
    // Kein Existenz-Leak: fremd, gelöscht oder nicht freigegeben ⇒ null.
    where: {
      id: dokumentId,
      clientId: route.mandantId,
      deletedAt: null,
      sharedWithClientAt: { not: null },
    },
  });
  if (!dokument) return null;
  if (sha256Hex !== undefined && Buffer.from(dokument.sha256).toString('hex') !== sha256Hex) {
    return null;
  }
  return dokument;
}

/**
 * Antwort für ein Dokument der Konsole: Ansicht (inline, Vorschau-Regeln) oder
 * Download. Ist der Objektspeicher gestört, ist beides eine feste 503.
 */
export async function konsoleDokumentAntwort(
  dokument: DocumentDeliverySource,
  art: 'inline' | 'attachment',
): Promise<Response> {
  if (art === 'attachment') {
    return documentDownloadResponse(dokument, { mimeSource: 'storage-when-present' });
  }
  try {
    const vorschau = await loadDocumentPreview(dokument);
    return new Response(vorschau.body, {
      status: 200,
      headers: { ...vorschau.headers, 'x-content-type-options': 'nosniff' },
    });
  } catch (fehler) {
    return storageFailureResponse(fehler, {
      component: 'taxone-datei',
      storageKey: dokument.key,
    });
  }
}
