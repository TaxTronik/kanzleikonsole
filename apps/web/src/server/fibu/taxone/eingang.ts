import 'server-only';

// =============================================================================
// Hineinwerfen in den taxone-Eingang (Rechnungen, Fotos, Kontoauszüge; F6,
// ADR 0016 Punkt 4).
// Fachkatalog: FIBU-PORTAL-001; im Dienst FIBU-SOURCE-IMPORT-001, FIBU-BANK-001
//
// Die Bytes bleiben in der Konsole. Je Datei:
//   1. Grenzen der Konsole vor jedem Scan: leer, größer als die Grenze des
//      Kerns je Datei (`MAX_INBOUND_FILE_BYTES`, 15 MB), mehr Dateien als der
//      Kern auf einmal annimmt (`MAX_INBOUND_FILES`), Format, das der Kern
//      weder als Beleg (`sniffInboundFile`) noch als Kontoauszug
//      (`inspectBankStatement`) liest. Einen erkannten Kontoauszug, den der Kern
//      nicht übernimmt (zu viele Buchungen, zu groß, unlesbar, unbekannter
//      Aufbau), nennt er mit seinem Grund (`bankRefusalText`, FP-A7-17). Die
//      Funktionen sind die des vendorten Kerns, keine eigene Regel; sie
//      verhindern nur, dass eine Datei, die fibu sicher ablehnt, acht Jahre
//      gesperrt im GoBD-Speicher liegt. Mehrere Konten in einer Datei erkennt
//      erst fibu; das steht danach am Beleg (./auszugsergebnis.ts).
//   2. Ablage über die Upload-Pipeline der Konsole (`runJournaledUpload`:
//      Journal, Virenscan, SHA-256, Object Lock) als Dokument des Mandanten:
//      Stufe GOBD, Klassifikation GOBD_INVOICE (Buchungsbeleg, acht Jahre;
//      Eingangsrechnungen und Kontoauszüge sind Buchungsbelege), im Portal
//      sichtbar wie ein eigener Upload (`sharedWithClientAt`). So legte schon
//      der Quellstand Eingangsdateien ab (76ca3380, server/taxone/store/files.ts,
//      `putInboundFile`: GOBD_INVOICE, sharedWithClientAt). Titel ist der
//      (für den Vertrag gültige) Dateiname, MIME-Typ der erkannte Typ: Der
//      Worker sendet beide aus der Dokumentzeile an fibu (server/fibu/belege.ts).
//      Dieselbe Transaktion bindet den Beleg an fibu (`fibuBelegBindenTx`).
//   3. Danach der Auftrag an den Worker (`fibuBelegEinreichenLassen`), der als
//      Systemakteur über `belegEinreichen` einreicht (Zweck TAXONE_EINGANG;
//      einen Kontoauszug erkennt fibu am Inhalt, `zweckNachInhalt`). Kommt der
//      Auftrag nicht zustande, reicht der Worker den gebundenen Beleg von selbst
//      nach.
//
// Die Auswertung kommt damit asynchron: Welche Eingänge entstehen, weiß die
// Konsole bei der Antwort noch nicht (siehe Route eingang/route.ts).
// Protokolliert wird der eigene Vorgang der Konsole (`document.upload`, Quelle
// `portal.taxone`); die fachliche Prüfkette führt fibu.
// =============================================================================

import { bankRefusalText, inspectBankStatement } from '@taxone/core';
import {
  inboundSkippedText,
  MAX_INBOUND_FILE_BYTES,
  MAX_INBOUND_FILES,
  sniffInboundFile,
} from '@taxone/core/client';
import { gueltigerDateiname, MimeSchema } from '@taxtronik/fibu-contract';
import { MAX_UPLOAD_BYTES } from '@taxtronik/storage';
import { StoredObjectError, UploadRejectedError } from '@taxtronik/storage/errors';
import { audit } from '@/server/actions/audit';
import { runJournaledUpload, uploadFailureCause } from '@/server/documents/journaled-upload';
import { createDocumentWithVersion } from '@/server/documents/upload-helpers';
import { fibuBelegBindenTx, fibuBelegEinreichenLassen } from '@/server/fibu/belege';
import { log } from '@/server/logger';
import { auszugskontoZusatz, type Auszugskontostand } from './auszugskonto';

/**
 * Obergrenze einer ganzen Sendung: die Grenze eines Uploads der Konsole
 * (`MAX_UPLOAD_BYTES`, 25 MiB), auf die auch die Reverse-Proxys eingestellt
 * sind (next.config.mjs: nginx 26M, Traefik 26 MiB). Der Quellstand nahm 60 MB,
 * die vor der App nie ankamen.
 */
export const MAX_TAXONE_SENDUNG_BYTES = MAX_UPLOAD_BYTES;

/** Gründe, aus denen eine Datei nicht angenommen wird (feste Texte, Sie-Form). */
export const EINGANG_GRUENDE = {
  leer: 'Die Datei ist leer.',
  zuGross: `Die Datei ist größer als ${MAX_INBOUND_FILE_BYTES / 1024 / 1024} MB.`,
  zuViele: `Mehr als ${MAX_INBOUND_FILES} Dateien auf einmal gehen nicht. Bitte laden Sie diese noch einmal hoch.`,
  format:
    'Dieses Format geht nicht. Möglich sind PDF, E-Rechnung (XML), Fotos (JPEG, PNG, WebP) und Kontoauszüge (CSV, CAMT).',
  schadsoftware:
    'Die Prüfung auf Schadsoftware hat angeschlagen. Die Datei wurde nicht angenommen.',
  nichtGeprueft:
    'Die Datei konnte gerade nicht geprüft werden. Bitte später noch einmal versuchen.',
  nichtGespeichert:
    'Die Datei konnte nicht gespeichert werden. Bitte später noch einmal versuchen.',
} as const;

export interface EingangKontext {
  tenantId: string;
  /** Mandant der Portal-Sitzung (geprüft über fibuPortalRoute). */
  mandantId: string;
  kontaktId: string;
  ip: string | null;
  userAgent: string | null;
}

export interface EingangAbgewiesen {
  fileName: string;
  reason: string;
  count?: number;
}

export interface EingangErgebnis {
  /** Gespeichert und zur Auswertung beauftragt (Dateinamen). */
  angenommen: string[];
  /** Nicht angenommen (vor oder bei der Ablage). */
  abgewiesen: EingangAbgewiesen[];
  /** Gespeichert und gebunden, aber ohne Auftrag: Der Worker reicht später nach. */
  nichtBeauftragt: string[];
  /** Unter den gespeicherten Dateien ist ein Kontoauszug (Bankkonto nötig, FP-A7-16). */
  kontoauszug: boolean;
}

/** Anzeigename der Datei; ist er für den Vertrag ungültig, ein neutraler Name. */
export function eingangDateiname(name: string): string {
  const bereinigt = name.trim().slice(0, 200);
  if (gueltigerDateiname(bereinigt)) return bereinigt;
  const endung = /\.([A-Za-z0-9]{1,5})$/.exec(bereinigt)?.[1];
  return endung ? `beleg.${endung.toLowerCase()}` : 'beleg';
}

function mimeFuer(erkannt: string | null | undefined, gemeldet: string): string {
  for (const wert of [erkannt, gemeldet]) {
    if (wert && MimeSchema.safeParse(wert).success) return wert;
  }
  return 'application/octet-stream';
}

function grundAus(fehler: unknown): string {
  const ursache = uploadFailureCause(fehler);
  if (ursache instanceof UploadRejectedError) {
    if (ursache.reason === 'INFECTED') return EINGANG_GRUENDE.schadsoftware;
    if (ursache.reason === 'TOO_LARGE') return EINGANG_GRUENDE.zuGross;
    if (ursache.reason === 'SCAN_ERROR') return EINGANG_GRUENDE.nichtGeprueft;
  }
  if (ursache instanceof StoredObjectError && ursache.reason === 'TOO_LARGE') {
    return EINGANG_GRUENDE.zuGross;
  }
  return EINGANG_GRUENDE.nichtGespeichert;
}

type Vorpruefung = { grund: string } | { grund: null; kontoauszug: boolean };

/** Was der Kern sicher nicht annimmt (Schritt 1 im Kopf); `grund: null`: weiter. */
function vorpruefung(bytes: Uint8Array, dateiname: string): Vorpruefung {
  if (bytes.byteLength === 0) return { grund: EINGANG_GRUENDE.leer };
  if (bytes.byteLength > MAX_INBOUND_FILE_BYTES) return { grund: EINGANG_GRUENDE.zuGross };
  const auszug = inspectBankStatement(bytes);
  if (auszug !== null) {
    return 'refused' in auszug
      ? { grund: bankRefusalText(auszug.refused) }
      : { grund: null, kontoauszug: true };
  }
  if (sniffInboundFile(bytes) !== null) return { grund: null, kontoauszug: false };
  // CSV ist ein mögliches Format: Unbekannt ist der Aufbau der Liste.
  return {
    grund: /\.csv$/i.test(dateiname.trim()) ? bankRefusalText('format') : EINGANG_GRUENDE.format,
  };
}

/** Mandant während der Ablage nicht mehr im Tenant (Vor- oder Nachprüfung). */
class MandantFehlt extends Error {
  constructor() {
    super('taxone-eingang: Mandant nicht im Tenant');
    this.name = 'MandantFehlt';
  }
}

/** Zweck und Einreicher jedes Belegs dieses Wegs (Bindung und Auftrag). */
const HERKUNFT = { zweck: 'TAXONE_EINGANG', vonArt: 'MANDANT' } as const;

interface Abgelegt {
  dokumentId: string;
  versionId: string;
  sha256: string;
  mime: string;
}

async function ablegen(
  k: EingangKontext,
  dateiname: string,
  gemeldet: string,
  bytes: Buffer,
): Promise<Abgelegt> {
  const context = {
    tenantId: k.tenantId,
    actorId: k.kontaktId,
    actorType: 'CLIENT_CONTACT',
  } as const;
  const { result } = await runJournaledUpload({
    context,
    source: 'portal.taxone.eingang',
    // Vor Scan und Journal und erneut im Commit: Mandant im Tenant.
    check: async (tx) => {
      const mandant = await tx.client.findFirst({
        where: { id: k.mandantId, tenantId: k.tenantId },
        select: { id: true },
      });
      if (!mandant) throw new MandantFehlt();
    },
    readBytes: async () => bytes,
    storage: () => ({ tier: 'GOBD', classification: 'GOBD_INVOICE' }),
    commitTx: async (tx, { commit }) => {
      const mime = mimeFuer(commit.detectedMime, gemeldet);
      const { document, version } = await createDocumentWithVersion(tx, {
        documentData: {
          tenantId: k.tenantId,
          clientId: k.mandantId,
          ownerStaffId: null,
          title: dateiname,
          classification: 'GOBD_INVOICE',
          mimeType: mime,
          // Eigener Beleg der Mandantin: im Portal sichtbar wie ein eigener Upload.
          sharedWithClientAt: new Date(),
          // E3 (K-T02): Eingangsweg Portal.
          origin: 'PORTAL_UPLOAD',
        },
        commit,
        createdById: k.kontaktId,
      });
      const sha256 = commit.sha256.toString('hex');
      await audit(tx, context, {
        action: 'document.upload',
        resourceType: 'document',
        resourceId: document.id,
        after: {
          title: dateiname,
          classification: 'GOBD_INVOICE',
          clientId: k.mandantId,
          sha256,
          source: 'portal.taxone',
        },
        ip: k.ip,
        userAgent: k.userAgent,
      });
      await fibuBelegBindenTx(tx, context, {
        tenantId: k.tenantId,
        mandantId: k.mandantId,
        dokumentId: document.id,
        versionId: version.id,
        sha256,
        ...HERKUNFT,
        vonId: k.kontaktId,
      });
      return { dokumentId: document.id, versionId: version.id, sha256, mime };
    },
  });
  return result;
}

async function beauftragen(k: EingangKontext, dateiname: string, a: Abgelegt): Promise<boolean> {
  try {
    await fibuBelegEinreichenLassen({
      tenantId: k.tenantId,
      mandantId: k.mandantId,
      dokumentId: a.dokumentId,
      versionId: a.versionId,
      sha256: a.sha256,
      dateiname,
      mime: a.mime,
      ...HERKUNFT,
      vonId: k.kontaktId,
    });
    return true;
  } catch (fehler) {
    log.error(
      {
        component: 'taxone-eingang',
        tenantId: k.tenantId,
        documentId: a.dokumentId,
        errName: fehler instanceof Error ? fehler.name : typeof fehler,
      },
      'taxone-eingang: Auswertung nicht beauftragt',
    );
    return false;
  }
}

async function eineDatei(k: EingangKontext, datei: File, e: EingangErgebnis): Promise<void> {
  const dateiname = eingangDateiname(datei.name);
  if (datei.size === 0) {
    e.abgewiesen.push({ fileName: dateiname, reason: EINGANG_GRUENDE.leer });
    return;
  }
  if (datei.size > MAX_INBOUND_FILE_BYTES) {
    e.abgewiesen.push({ fileName: dateiname, reason: EINGANG_GRUENDE.zuGross });
    return;
  }
  // Nur einmal einlesen; Vorprüfung und Ablage sehen dieselben Bytes (FP-A9-14).
  const inhalt = await datei.arrayBuffer();
  const geprueft = vorpruefung(new Uint8Array(inhalt), datei.name);
  if (geprueft.grund !== null) {
    e.abgewiesen.push({ fileName: dateiname, reason: geprueft.grund });
    return;
  }
  let abgelegt: Abgelegt;
  try {
    abgelegt = await ablegen(k, dateiname, datei.type, Buffer.from(inhalt));
  } catch (fehler) {
    const reason = grundAus(fehler);
    if (reason === EINGANG_GRUENDE.nichtGespeichert) {
      log.error(
        {
          component: 'taxone-eingang',
          tenantId: k.tenantId,
          errName: fehler instanceof Error ? fehler.name : typeof fehler,
        },
        'taxone-eingang: Ablage fehlgeschlagen',
      );
    }
    e.abgewiesen.push({ fileName: dateiname, reason });
    return;
  }
  e.kontoauszug ||= geprueft.kontoauszug;
  if (await beauftragen(k, dateiname, abgelegt)) e.angenommen.push(dateiname);
  else e.nichtBeauftragt.push(dateiname);
}

/**
 * Nimmt die Dateien einer Sendung nacheinander an (Ablauf im Kopf). Wirft
 * nicht: Jede Datei endet als angenommen, abgewiesen oder nicht beauftragt.
 */
export async function taxoneEingangAnnehmen(
  k: EingangKontext,
  dateien: readonly File[],
): Promise<EingangErgebnis> {
  const ergebnis: EingangErgebnis = {
    angenommen: [],
    abgewiesen: [],
    nichtBeauftragt: [],
    kontoauszug: false,
  };
  const zuViele = dateien.slice(MAX_INBOUND_FILES);
  if (zuViele.length > 0) {
    const namen = zuViele.map((datei) => eingangDateiname(datei.name));
    ergebnis.abgewiesen.push({
      fileName:
        namen.length <= 2
          ? namen.join(', ')
          : `${namen.slice(0, 2).join(', ')} und ${namen.length - 2} weitere`,
      reason: EINGANG_GRUENDE.zuViele,
      count: namen.length,
    });
  }
  for (const datei of dateien.slice(0, MAX_INBOUND_FILES)) {
    await eineDatei(k, datei, ergebnis);
  }
  return ergebnis;
}

// ---------------------------------------------------------------------------
// Antwort an die Oberfläche
// ---------------------------------------------------------------------------
//
// @taxone/ui erwartet `{ ok: true, data: UploadResult }` mit den IDs der neuen
// Eingänge (`created`) oder `{ ok: false, error }` (inbound-upload.ts). Die IDs
// gibt es erst nach der Auswertung in fibu; ein `created` ohne sie oder ein
// leeres Ergebnis („Es ist nichts angekommen“) wäre vorgetäuscht. Die Route
// antwortet deshalb ehrlich mit `ok: false` und einem Text, der sagt, was
// angekommen ist und dass die Auswertung noch läuft (Status 202), und nennt,
// was nicht angenommen wurde. Die Oberfläche zeigt den Text als Meldung und
// lädt nicht von selbst neu. Abweichung zum Quellstand (synchron, mit IDs) im
// Bericht F6; eine Erweiterung von `UploadResult` um „angenommen, Auswertung
// läuft“ ist ein Änderungswunsch an taxone.

/** Ergebnis in der Form `{ ok: false, error }` (@taxone/ui `UploadOutcome`). */
export interface EingangAntwort {
  status: number;
  body: { ok: false; error: string };
}

function liste(namen: readonly string[]): string {
  return namen.length === 1 ? `„${namen[0]}“` : `${namen.length} Dateien`;
}

/**
 * Text und Status zu einer Sendung (siehe oben). `auszugskonto`: Stand des Bankkontos,
 * wenn ein Kontoauszug dabei ist und der Stand zu lesen war.
 */
export function eingangAntwort(
  e: EingangErgebnis,
  auszugskonto: Auszugskontostand | null = null,
): EingangAntwort {
  const teile: string[] = [];
  if (e.angenommen.length > 0) {
    teile.push(
      `${liste(e.angenommen)} ${e.angenommen.length === 1 ? 'ist' : 'sind'} angekommen. Die Auswertung läuft noch und dauert einen Moment. Laden Sie die Seite gleich neu, dann sehen Sie das Ergebnis.`,
    );
  }
  if (e.nichtBeauftragt.length > 0) {
    teile.push(
      `${liste(e.nichtBeauftragt)} ${e.nichtBeauftragt.length === 1 ? 'ist' : 'sind'} angekommen. Die Auswertung verzögert sich gerade und startet später von selbst. Bitte laden Sie die Datei nicht noch einmal hoch.`,
    );
  }
  const zusatz = e.kontoauszug ? auszugskontoZusatz(auszugskonto) : null;
  if (zusatz) teile.push(zusatz);
  const abgewiesen = inboundSkippedText(e.abgewiesen, 2);
  if (abgewiesen) teile.push(abgewiesen);
  const text = teile.join(' ') || EINGANG_GRUENDE.nichtGespeichert;
  return { status: eingangStatus(e), body: { ok: false, error: text } };
}

function eingangStatus(e: EingangErgebnis): number {
  if (e.angenommen.length > 0 || e.nichtBeauftragt.length > 0) return 202;
  if (e.abgewiesen.length > 0 && e.abgewiesen.every((a) => a.reason === EINGANG_GRUENDE.zuGross)) {
    return 413;
  }
  return 422;
}
