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
//   2. fibu liefert die Referenz für diese Freigabe JETZT, zu genau dem Beleg
//      (`prueferBelegLesen`, ID des Dokuments) oder Export (`prueferExportLesen`,
//      ID des Exports) der Adresse: Widerruf oder Ablauf ergeben 403, ein
//      unbekannter Gegenstand oder einer außerhalb des Umfangs 404. Die Listen
//      kommen seitenweise und taugen dafür nicht (FP-A3-08).
//   3. Die Konsole findet das Dokument im Tenant beim Mandanten der Freigabe,
//      nicht gelöscht, mit offener eigener Bindung an fibu
//      (`fibu_document_reference`, nicht freigegeben) auf die von fibu
//      genannte Fassung. Ausgangsrechnungen stellt fibu selbst aus und nennt
//      dafür eine eigene Dokument-ID und als Fassung die Abhol-ID; die Bindung
//      führt zu Dokument und Fassung der Konsole (`gebundeneDokumente`).
//   4. Die neueste Fassung des Dokuments ist genau die gebundene Fassung mit
//      dem von fibu genannten SHA-256 (solange die Bindung offen ist, sperrt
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
import { referenzSchluessel } from '@/app/staff/(protected)/clients/[id]/fibu/belege/dokumente';
import { isUuid } from '@/lib/uuid';
import { documentDownloadResponse, loadDocumentDelivery } from '@/server/documents/delivery';
import { lesbarerFehler } from '@/server/fibu/fehlerseite';
import { fibuRouteAntwort } from '@/server/fibu/route';
import { fibuLesenOptional, fibuPrueferSeite, type FibuPrueferSeite } from '@/server/fibu/seite';
import type { FibuSeitenZustand } from '@/server/fibu/zustand';
import { gebundeneDokumente } from './seite';

export type PrueferDateiQuelle = 'belege' | 'exporte';

interface Referenz {
  dokumentId: string;
  versionId: string;
  sha256: string;
}

type Freigegeben =
  { ok: true; referenz: Referenz | null } | { ok: false; zustand: FibuSeitenZustand };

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

/**
 * Referenz, die fibu für diese Freigabe gerade zu dem Beleg (`id` des Dokuments)
 * oder Export (`id` des Exports) liefert. `null`: nicht im Umfang, oder das
 * Archiv liegt noch nicht in der Konsole.
 */
async function referenzAusFibu(
  seite: FibuPrueferSeite,
  quelle: PrueferDateiQuelle,
  id: string,
): Promise<Freigegeben> {
  if (quelle === 'belege') {
    const gelesen = await fibuLesenOptional(seite, ENDPUNKTE.prueferBelegLesen, {
      params: { dokumentId: id },
    });
    if (!gelesen.ok) return gelesen;
    const beleg = gelesen.daten?.document.beleg ?? null;
    return { ok: true, referenz: beleg?.dokumentId.toLowerCase() === id ? beleg : null };
  }
  const gelesen = await fibuLesenOptional(seite, ENDPUNKTE.prueferExportLesen, {
    params: { exportId: id },
  });
  if (!gelesen.ok) return gelesen;
  const auftrag = gelesen.daten?.export ?? null;
  return { ok: true, referenz: auftrag?.id.toLowerCase() === id ? auftrag.dokument : null };
}

interface PrueferDateiEingabe {
  grantId: string;
  id: string;
  quelle: PrueferDateiQuelle;
}

/**
 * Antwort eines Download-Handlers der Prüferansicht. Muss der erste Aufruf des
 * Handlers sein (nach `await params`).
 */
export async function prueferDateiAntwort(
  request: NextRequest,
  eingabe: PrueferDateiEingabe,
): Promise<Response> {
  return lesbarerFehler(request, await prueferDatei(request, eingabe));
}

async function prueferDatei(
  request: NextRequest,
  eingabe: PrueferDateiEingabe,
): Promise<NextResponse> {
  const seite = await fibuPrueferSeite(eingabe.grantId);
  if (!seite.ok) return zustandsAntwort(seite.zustand);
  if (!isUuid(eingabe.id)) return fibuRouteAntwort('NICHT_GEFUNDEN');
  const freigabe = seite.freigabe!;

  const gelesen = await referenzAusFibu(seite, eingabe.quelle, eingabe.id.toLowerCase());
  if (!gelesen.ok) return zustandsAntwort(gelesen.zustand);
  if (gelesen.referenz === null) return fibuRouteAntwort('NICHT_GEFUNDEN');
  const { referenz } = gelesen;
  const gebunden = (await gebundeneDokumente(seite, [referenz])).get(referenzSchluessel(referenz));
  if (!gebunden) return fibuRouteAntwort('NICHT_GEFUNDEN');

  const { tenantId, staffId } = seite.session.user;
  const dokument = await loadDocumentDelivery({
    tenantId,
    actorId: staffId,
    actorType: 'STAFF',
    documentId: gebunden.id,
    action: 'document.download',
    request,
    where: {
      id: gebunden.id,
      tenantId,
      clientId: freigabe.mandantId,
      deletedAt: null,
      fibuReferences: {
        some: {
          tenantId,
          clientId: freigabe.mandantId,
          releasedAt: null,
          documentVersionId: gebunden.versionId,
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
      return gebunden.versionId === neueste.id && referenz.sha256.toLowerCase() === sha256;
    },
  });
  if (!dokument) return fibuRouteAntwort('NICHT_GEFUNDEN');
  return documentDownloadResponse(dokument, { mimeSource: 'validated-document' });
}
