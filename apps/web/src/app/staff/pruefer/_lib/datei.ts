import 'server-only';

// =============================================================================
// Download für Prüfer: Belege und Exportarchive (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-AUDITOR-ACCESS-001,
// FIBU-NACHWEIS-001 (ungeprüfte Entwürfe)
//
// Belege und Exportarchive sind Dokumente der Konsole; fibu hält nur
// Referenzen (Dokument, Fassung, SHA-256) und entscheidet, welche davon im
// Umfang einer Freigabe liegen. Ein Prüfer erhält eine Datei nur, wenn ALLE
// Bedingungen gelten, jede für sich fail closed:
//
//   1. `fibuPrueferSeite(grantId)`: Prüfersitzung, eigene nutzbare Freigabe,
//      Mandant im Tenant und nicht anonymisiert, Akteur mit `pfg` (sonst
//      Anmeldung bzw. 404).
//   2. fibu liefert die Referenz für diese Freigabe JETZT (`prueferBelegeLesen`
//      bzw. `prueferExporteLesen`, ohne Filter): Widerruf, Ablauf oder ein
//      Dokument außerhalb des Umfangs ergeben 403/404 bzw. keinen Treffer.
//   3. Die Konsole findet das Dokument im Tenant beim Mandanten der Freigabe,
//      nicht gelöscht, mit offener eigener Bindung an fibu
//      (`fibu_document_reference`, nicht freigegeben) auf eine der von fibu
//      genannten Fassungen.
//   4. Die neueste Fassung des Dokuments ist genau eine von fibu genannte
//      Fassung mit demselben SHA-256 (solange die Bindung offen ist, sperrt
//      die Datenbank neue Fassungen: `guard_fibu_referenced_document_version`).
//      Eine ältere, gebundene Fassung liefert die Dokumentauslieferung nicht
//      aus; dann 404.
//
// Ausgeliefert wird über die Dokumentauslieferung der Konsole
// (server/documents/delivery.ts): Lohnunterlagen nur mit Recht (ein
// Prüferkonto hat keins), Audit `document.download` mit dem Prüferkonto als
// Akteur (STAFF), SHA-256 und Größe beim Streamen geprüft, `no-store`.
// =============================================================================

import type { NextRequest, NextResponse } from 'next/server';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { isUuid } from '@/lib/uuid';
import { documentDownloadResponse, loadDocumentDelivery } from '@/server/documents/delivery';
import { fibuRouteAntwort } from '@/server/fibu/route';
import { fibuLesen, fibuPrueferSeite, type FibuPrueferSeite } from '@/server/fibu/seite';
import type { FibuSeitenZustand } from '@/server/fibu/zustand';

export type PrueferDateiQuelle = 'belege' | 'exporte';

interface Referenz {
  dokumentId: string;
  versionId: string;
  sha256: string;
}

type Referenzen = { ok: true; referenzen: Referenz[] } | { ok: false; zustand: FibuSeitenZustand };

/** Seitenzustand → feste JSON-Antwort der fibu-Routen (nie Texte des Dienstes). */
export function zustandsAntwort(zustand: FibuSeitenZustand): NextResponse {
  switch (zustand.art) {
    case 'NICHT_KONFIGURIERT':
      return fibuRouteAntwort('NICHT_GEFUNDEN');
    case 'KEIN_ZUGRIFF':
      return fibuRouteAntwort(zustand.neuAnmelden ? 'NEU_ANMELDEN' : 'KEIN_RECHT');
    case 'ANFRAGE_UNGUELTIG':
      return fibuRouteAntwort('ANFRAGE_UNGUELTIG', zustand.requestId);
    case 'NICHT_ERREICHBAR':
      return fibuRouteAntwort('NICHT_ERREICHBAR', zustand.requestId);
  }
}

/** Referenzen, die fibu für diese Freigabe gerade zu dem Dokument liefert. */
async function referenzenAusFibu(
  seite: FibuPrueferSeite,
  quelle: PrueferDateiQuelle,
  dokumentId: string,
): Promise<Referenzen> {
  const passend = (referenz: Referenz | null): referenz is Referenz =>
    referenz !== null && referenz.dokumentId.toLowerCase() === dokumentId;
  if (quelle === 'belege') {
    const gelesen = await fibuLesen(seite, ENDPUNKTE.prueferBelegeLesen);
    if (!gelesen.ok) return gelesen;
    return { ok: true, referenzen: gelesen.daten.documents.map((d) => d.beleg).filter(passend) };
  }
  const gelesen = await fibuLesen(seite, ENDPUNKTE.prueferExporteLesen);
  if (!gelesen.ok) return gelesen;
  return { ok: true, referenzen: gelesen.daten.exports.map((e) => e.dokument).filter(passend) };
}

/**
 * Antwort eines Download-Handlers der Prüferansicht. Muss der erste Aufruf des
 * Handlers sein (nach `await params`).
 */
export async function prueferDateiAntwort(
  request: NextRequest,
  eingabe: { grantId: string; dokumentId: string; quelle: PrueferDateiQuelle },
): Promise<NextResponse> {
  const seite = await fibuPrueferSeite(eingabe.grantId);
  if (!seite.ok) return zustandsAntwort(seite.zustand);
  if (!isUuid(eingabe.dokumentId)) return fibuRouteAntwort('NICHT_GEFUNDEN');
  const dokumentId = eingabe.dokumentId.toLowerCase();
  const freigabe = seite.freigabe!;

  const gelesen = await referenzenAusFibu(seite, eingabe.quelle, dokumentId);
  if (!gelesen.ok) return zustandsAntwort(gelesen.zustand);
  if (gelesen.referenzen.length === 0) return fibuRouteAntwort('NICHT_GEFUNDEN');
  const fassungen = gelesen.referenzen.map((r) => ({
    versionId: r.versionId.toLowerCase(),
    sha256: r.sha256.toLowerCase(),
  }));

  const { tenantId, staffId } = seite.session.user;
  const dokument = await loadDocumentDelivery({
    tenantId,
    actorId: staffId,
    actorType: 'STAFF',
    documentId: dokumentId,
    action: 'document.download',
    request,
    where: {
      id: dokumentId,
      tenantId,
      clientId: freigabe.mandantId,
      deletedAt: null,
      fibuReferences: {
        some: {
          tenantId,
          clientId: freigabe.mandantId,
          releasedAt: null,
          documentVersionId: { in: fassungen.map((f) => f.versionId) },
        },
      },
    },
    authorize: async (tx, kandidat) => {
      if (kandidat.clientId !== freigabe.mandantId) return false;
      const neueste = await tx.documentVersion.findFirst({
        where: { documentId: kandidat.id },
        orderBy: { versionNo: 'desc' },
        select: { id: true, sha256: true },
      });
      if (!neueste) return false;
      const sha256 = Buffer.from(neueste.sha256).toString('hex');
      return fassungen.some((f) => f.versionId === neueste.id && f.sha256 === sha256);
    },
  });
  if (!dokument) return fibuRouteAntwort('NICHT_GEFUNDEN');
  return documentDownloadResponse(dokument, { mimeSource: 'validated-document' });
}
