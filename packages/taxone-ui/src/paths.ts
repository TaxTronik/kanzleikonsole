// Routen der taxone-Oberfläche relativ zu einem Basis-Pfad. Standalone: ''.
// Im Mandantenportal z. B. '/portal/taxone'.

import type { DocumentKind } from '@taxone/core/client';
import {
  bankSearch,
  documentListSearch,
  pileSearch,
  travelSearch,
  type DocumentListView,
  type TravelPages,
} from './list-search';

export function taxonePaths(basePath = '', apiBasePath?: string) {
  const base = basePath.replace(/\/$/, '');
  // Das Portal führt seine API-Routen unter einem eigenen Präfix.
  const api = (apiBasePath ?? `${base}/api`).replace(/\/$/, '');
  // Mit der Art 'offer' liegt ein Angebot unter „Angebote", damit das Menü dort
  // markiert bleibt. Ohne Art bleibt es bei /belege, wie bisher.
  const documentBase = (kind?: DocumentKind) =>
    `${base}/${kind === 'offer' ? 'angebote' : 'belege'}`;
  return {
    home: `${base}/`,
    /** Die Tagesfrage für heute. */
    today: `${base}/heute`,
    /** Die Tagesfrage für einen bestimmten Tag (JJJJ-MM-TT); ohne Angabe heute. */
    daily: (date?: string) => `${base}/heute${date ? `?tag=${encodeURIComponent(date)}` : ''}`,
    /** Feste Termine der Woche. */
    plan: `${base}/heute/plan`,
    /** Der Monatslauf; mit Monat (JJJJ-MM) für einen bestimmten. */
    monthly: (month?: string) =>
      `${base}/monatslauf${month ? `?monat=${encodeURIComponent(month)}` : ''}`,
    invoices: `${base}/rechnungen`,
    newInvoice: `${base}/rechnungen/neu`,
    offers: `${base}/angebote`,
    newOffer: `${base}/angebote/neu`,
    /** Ein Ausschnitt der Rechnungen oder Angebote; die Seite liest ihn mit `readDocumentList`. */
    documentList: (kind: 'invoice' | 'offer', view: DocumentListView = {}) =>
      `${base}/${kind === 'offer' ? 'angebote' : 'rechnungen'}${documentListSearch(view)}`,
    /**
     * Ein Beleg; `kind` mitgeben, wo die Art bekannt ist (Angebote unter /angebote).
     * Die Host-Anwendung führt dafür die Seiten `angebote/[id]` und
     * `angebote/[id]/bearbeiten`, samt Umleitung bei falscher Art (README,
     * „Einbindung in das Mandantenportal"); sonst endet jedes Angebot mit 404.
     */
    document: (id: string, kind?: DocumentKind) => `${documentBase(kind)}/${id}`,
    editDocument: (id: string, kind?: DocumentKind) => `${documentBase(kind)}/${id}/bearbeiten`,
    file: (id: string, kind: 'pdf' | 'xml' | 'xrechnung' | 'nachweis') =>
      `${api}/belege/${id}/${kind}`,
    customers: `${base}/kunden`,
    newCustomer: `${base}/kunden/neu`,
    customer: (id: string) => `${base}/kunden/${id}`,
    catalog: `${base}/leistungen`,
    newCatalogItem: `${base}/leistungen/neu`,
    catalogItem: (id: string) => `${base}/leistungen/${id}`,
    travel: `${base}/fahrten`,
    /** Die Fahrten mit der Seite je Liste; die Abrechnungen stehen weiter unten. */
    travelPages: (pages: TravelPages) => `${base}/fahrten${travelSearch(pages)}`,
    newTrip: `${base}/fahrten/neu`,
    /** „Losfahren" und „Angekommen": eine Fahrt mit zwei Tipps. */
    drive: `${base}/fahrten/unterwegs`,
    /** Dieselbe Seite, die eine laufende Fahrt gleich beendet und den Standort bestimmt. */
    driveArrive: `${base}/fahrten/unterwegs?ankunft=1`,
    trip: (id: string) => `${base}/fahrten/${id}`,
    places: `${base}/fahrten/orte`,
    travelStatement: (id: string) => `${base}/fahrten/abrechnungen/${id}`,
    inbound: `${base}/eingang`,
    /** Der Eingang, gefiltert auf das, was bei der betreuenden Stelle liegt. */
    inboundHandedOver: `${base}/eingang?ansicht=abgegeben`,
    /** Die Seite „Belege" mit einer Seite der Fragen zum Kontoauszug (`readBankPage`). */
    bankQuestions: (page = 1) => `${base}/eingang${bankSearch(page)}#konto`,
    inboundItem: (id: string) => `${base}/eingang/${id}`,
    /** Nimmt Dateien als Formular (Feld `files`) an und antwortet mit JSON. */
    inboundUpload: `${api}/eingang`,
    inboundFile: (id: string, fileId: string, download = false) =>
      `${api}/eingang/${id}/${fileId}${download ? '?download' : ''}`,
    /** Der Stapel liegt auf der Seite „Belege"; eine eigene Seite „Zuordnung" gibt es nicht mehr. */
    assignment: `${base}/eingang`,
    /** Die Seite „Belege", mit diesem Beleg oben auf dem Stapel. */
    assignmentItem: (id: string) => `${base}/eingang?beleg=${encodeURIComponent(id)}`,
    /** Die Seite „Belege" mit so vielen Belegen auf dem Stapel (`readPile`), `topId` oben. */
    pile: (limit: number, topId?: string | null) => `${base}/eingang${pileSearch(limit, topId)}`,
    accounts: `${base}/konten`,
    /** `year`: Jahr, in dem der Zeitraum beginnt; ohne Angabe der laufende. */
    account: (id: string, year?: number) =>
      `${base}/konten/${encodeURIComponent(id)}${year ? `?jahr=${year}` : ''}`,
    accountsYear: (year: number) => `${base}/konten?jahr=${year}`,
    /** Buchungen eines Zeitraums als CSV-Datei. */
    accountsExport: (year: number) => `${api}/konten/export?jahr=${year}`,
    health: `${base}/pruefung`,
    setup: `${base}/einrichtung`,
    help: `${base}/hilfe`,
    settings: `${base}/einstellungen`,
    design: `${base}/einstellungen/design`,
    /** Das Logo; `sha256` hält die Adresse je Bild eindeutig. */
    logo: (sha256: string) => `${api}/design/logo?v=${sha256}`,
    /** Beispielrechnung im gespeicherten Design als PDF. */
    designSample: `${api}/design/vorschau`,
    advisor: `${base}/betreuung`,
    /** Abgegebene Fragen und die Antworten der betreuenden Stelle. */
    questions: `${base}/fragen`,
    /** Nimmt den Gesprächsverlauf als JSON an und antwortet mit einer JSON-Zeile je Ereignis. */
    assistant: `${api}/assistent`,
    /**
     * Ob taxone einen Beleg noch liest: GET, Antwort `{ reading: boolean }`. Kennt
     * die Host-Anwendung die Adresse nicht, lädt der Stapel stattdessen die Seite neu.
     */
    inboundStatus: (id: string) => `${api}/eingang/${encodeURIComponent(id)}/stand`,
  };
}

export type TaxonePaths = ReturnType<typeof taxonePaths>;
