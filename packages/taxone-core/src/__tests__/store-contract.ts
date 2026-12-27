// =============================================================================
// Vertrag des Speicher-Ports (../store.ts): Was jeder Adapter zusagen muss,
// geprüft an Ergebnissen, nicht an Fehlertexten. Läuft gegen den Arbeitsspeicher
// (store.test.ts) und gegen SQLite in der Standalone-App
// (apps/standalone/src/server/__tests__/sqlite-store.test.ts); ein weiterer
// Adapter (etwa im Portal) ruft `storeContract` mit seinem eigenen Speicher auf.
//
// Alle Daten sind erfunden. Der Fachkern prüft vieles schon vorher; hier geht
// es um das Netz darunter, das auch hält, wenn ein Aufruf am Fachkern vorbeigeht.
//
// Damit derselbe Vertrag auch einen Adapter auf einer relationalen Datenbank
// prüft, der Verweise und Hashes selbst nachhält:
//   - Jeder Fall vergibt neue Kennungen (UUID, wie der Fachkern selbst). Mehrere
//     Bestände in einer Datenbank sehen so nie dieselbe Kennung.
//   - Der Hash einer Datei ist der SHA-256 ihrer Bytes.
//   - Jeder Verweis zeigt auf etwas, das im Bestand liegt: Betrieb und Orte
//     einer Fahrt, die Abrechnung, die eine Fahrt enthält, Belege einer
//     Zuordnung oder eines Stornos.
//   - Was nur die betreuende Stelle tut (Betriebe anlegen, Fragen beantworten),
//     tut der Vertrag über `advisor`. Ein Adapter mit getrennten Rollen liefert
//     dafür einen zweiten Zugang zum selben Bestand (`StorePair`); ohne ihn ist
//     es derselbe Speicher.
// =============================================================================

import { afterEach, describe, expect, it } from 'vitest';
import type { BankTransaction } from '../bank';
import { sha256Hex } from '../hash';
import {
  inboundTraits,
  relatedInbound,
  type InboundInvoice,
  type InboundStoredFile,
} from '../inbound';
import {
  payableInbound,
  payableInvoice,
  type InboundSelection,
  type TravelSelection,
  type TravelStatementQuery,
} from '../pages';
import type { AdvisorQuestion } from '../questions';
import type { AuditEntry, BankQuery, InboundQuery, Store, StoreTx } from '../store';
import type { Place, TravelStatement, Trip } from '../travel';
import type { BusinessUnit, Customer, Document, StoredFile } from '../types';

const NOW = '2027-01-29T09:00:00.000Z';
const YEAR = 2027;

/** Neue Kennung je Fall, wie der Fachkern sie vergibt. */
const newId = (): string => crypto.randomUUID();

function draftOf(id: string): Document {
  return {
    id,
    kind: 'invoice',
    status: 'draft',
    number: null,
    customerId: null,
    issueDate: '2027-01-29',
    serviceDate: '2027-01-28',
    servicePeriod: null,
    dueDate: null,
    validUntil: null,
    priceMode: 'gross',
    lines: [],
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function issuedOf(id: string, number: string): Document {
  return {
    ...draftOf(id),
    status: 'open',
    number,
    dueDate: '2027-02-12',
    finalizedAt: NOW,
    contentHash: 'a'.repeat(64),
  };
}

/** Eine Position eines Betriebs. */
function line(businessUnitId: string): Document['lines'][number] {
  return {
    id: newId(),
    catalogItemId: null,
    businessUnitId,
    name: 'Beispielleistung',
    quantity: 1,
    unit: 'C62',
    unitPriceCents: 1000,
    vat: { kind: 'taxable', ratePercent: 19 },
  };
}

/** Eine ausgestellte Rechnung über `cents`. */
function amountOf(index: number, cents: number, more: Partial<Document>): Document {
  return {
    ...issuedOf(newId(), `RE-2027-${String(index).padStart(4, '0')}`),
    totals: { grossCents: cents, netCents: cents, vatCents: 0, lines: [], groups: [] },
    ...more,
  };
}

function cancellationOf(id: string, number: string, cancelsDocumentId: string): Document {
  return { ...issuedOf(id, number), kind: 'cancellation', status: 'final', cancelsDocumentId };
}

async function fileOf(
  documentId: string,
  kind: StoredFile['kind'] = 'pdf',
  content = [1, 2, 3],
): Promise<StoredFile> {
  const bytes = new Uint8Array(content);
  return {
    documentId,
    kind,
    fileName: `beleg.${kind === 'pdf' ? 'pdf' : 'xml'}`,
    mimeType: kind === 'pdf' ? 'application/pdf' : 'application/xml',
    bytes,
    sha256: await sha256Hex(bytes),
  };
}

function unitOf(id: string): BusinessUnit {
  return { id, kind: 'LUF', name: 'Hof Beispiel', shortName: 'Hof', fiscalYearStartMonth: 1 };
}

function placeOf(id: string, name: string): Place {
  return { id, name };
}

interface TripRefs {
  unitId: string;
  fromPlaceId: string;
  toPlaceId: string;
}

function tripOf(id: string, refs: TripRefs, statementId?: string): Trip {
  return {
    id,
    date: '2027-01-12',
    businessUnitId: refs.unitId,
    fromPlaceId: refs.fromPlaceId,
    toPlaceId: refs.toPlaceId,
    from: { name: 'Hof' },
    to: { name: 'Tierarzt' },
    roundTrip: true,
    oneWayMeters: 8000,
    meters: 16000,
    purpose: 'Impfung',
    ...(statementId ? { statementId } : {}),
    createdAt: NOW,
    updatedAt: NOW,
  };
}

/** Abrechnung, die die übergebenen Fahrten enthält (30 Cent je Kilometer). */
function statementOf(id: string, number: string, trips: readonly Trip[] = []): TravelStatement {
  const lines = trips.map((trip) => ({
    id: trip.id,
    date: trip.date,
    businessUnitId: trip.businessUnitId,
    from: trip.from,
    to: trip.to,
    roundTrip: trip.roundTrip,
    meters: trip.meters,
    purpose: trip.purpose,
    amountCents: Math.round((trip.meters * 30) / 1000),
    recordedAt: NOW,
  }));
  const meters = lines.reduce((sum, line) => sum + line.meters, 0);
  const amountCents = lines.reduce((sum, line) => sum + line.amountCents, 0);
  const unitId = trips[0]?.businessUnitId;
  return {
    id,
    number,
    issuedAt: NOW,
    issueDate: '2027-01-29',
    period: { start: '2027-01-01', end: '2027-01-31' },
    rateCentsPerKm: 30,
    seller: {
      name: 'Musterhof Beispiel',
      street: 'Feldweg 1',
      postalCode: '12345',
      city: 'Musterdorf',
    },
    trips: lines,
    groups: unitId
      ? [{ businessUnitId: unitId, name: 'Hof Beispiel', trips: lines.length, meters, amountCents }]
      : [],
    meters,
    amountCents,
    contentHash: 'c'.repeat(64),
  };
}

function customerOf(name: string, index: number): Customer {
  return {
    id: newId(),
    kind: 'private',
    number: `K-${String(index).padStart(4, '0')}`,
    name,
    street: 'Weg 1',
    postalCode: '12345',
    city: 'Musterdorf',
    countryIso: 'DE',
  };
}

const RECEIPT = [0xff, 0xd8, 0xff];

async function inboundOf(id: string, fileId: string): Promise<InboundInvoice> {
  return {
    id,
    status: 'new',
    source: 'upload',
    format: 'image',
    receivedAt: NOW,
    businessUnitId: null,
    supplierName: '',
    invoiceNumber: '',
    invoiceDate: null,
    dueDate: null,
    docType: 'invoice',
    currency: 'EUR',
    netCents: null,
    vatCents: null,
    grossCents: null,
    extracted: false,
    files: [
      {
        id: fileId,
        fileName: 'bon.jpg',
        type: 'jpeg',
        size: RECEIPT.length,
        sha256: await sha256Hex(new Uint8Array(RECEIPT)),
        role: 'invoice',
      },
    ],
    createdAt: NOW,
    updatedAt: NOW,
  };
}

async function inboundFileOf(inboundId: string, fileId: string): Promise<InboundStoredFile> {
  const bytes = new Uint8Array(RECEIPT);
  return {
    inboundId,
    fileId,
    fileName: 'bon.jpg',
    mimeType: 'image/jpeg',
    bytes,
    sha256: await sha256Hex(bytes),
  };
}

function bookingOf(id: string): BankTransaction {
  return {
    id,
    fingerprint: `fp-${id}`,
    importedAt: NOW,
    bookingDate: '2027-01-02',
    amountCents: -4500,
    counterparty: 'Landhandel Beispiel',
    purpose: 'Futter',
  };
}

function auditOf(index: number, prevHash: string | null): Omit<AuditEntry, 'seq'> {
  return {
    at: NOW,
    action: 'test:entry',
    documentId: null,
    hash: `hash-${index}`,
    prevHash,
    detail: '{}',
  };
}

/**
 * Zwei Zugänge zum selben Bestand für einen Adapter mit getrennten Rollen:
 * `store` für die Nutzerin, `advisor` für die betreuende Stelle.
 */
export interface StorePair {
  store: Store;
  advisor: Store;
}

/**
 * Prüft einen Adapter des Speicher-Ports. `make` liefert je Fall einen neuen,
 * leeren Bestand: einen Speicher oder ein `StorePair`. `after` räumt jeden
 * gelieferten Speicher danach auf (etwa: Datenbank schließen).
 */
export function storeContract(
  name: string,
  make: () => Store | StorePair,
  after?: (store: Store) => Promise<void>,
): void {
  describe(`Speicher-Port: ${name}`, () => {
    const opened: Store[] = [];
    const openPair = (): StorePair => {
      const made = make();
      const pair = 'transaction' in made ? { store: made, advisor: made } : made;
      for (const store of new Set([pair.store, pair.advisor])) opened.push(store);
      return pair;
    };
    const open = (): Store => openPair().store;
    afterEach(async () => {
      for (const store of opened.splice(0)) await after?.(store);
    });
    const read = <T>(store: Store, work: (tx: StoreTx) => Promise<T>): Promise<T> =>
      store.transaction(work);

    it('rollt eine abgebrochene Transaktion ganz zurück, auch die vergebene Nummer', async () => {
      const store = open();
      const doc = newId();
      await expect(
        store.transaction(async (tx) => {
          await tx.insertDocument(issuedOf(doc, 'RE-2027-0001'));
          expect(await tx.nextNumber('invoice', YEAR)).toBe(1);
          throw new Error('Abbruch nach dem Vergeben der Nummer');
        }),
      ).rejects.toThrow();
      expect(
        await read(store, async (tx) => ({
          document: await tx.getDocument(doc),
          last: await tx.lastNumber('invoice', YEAR),
        })),
      ).toEqual({ document: null, last: 0 });

      // Danach zählt der Nummernkreis lückenlos weiter, je Kreis und Jahr.
      expect(await read(store, (tx) => tx.nextNumber('invoice', YEAR))).toBe(1);
      expect(await read(store, (tx) => tx.nextNumber('invoice', YEAR))).toBe(2);
      expect(await read(store, (tx) => tx.nextNumber('invoice', YEAR + 1))).toBe(1);
      expect(await read(store, (tx) => tx.lastNumber('offer', YEAR))).toBe(0);
      expect(await read(store, (tx) => tx.lastNumber('invoice', YEAR))).toBe(2);
    });

    it('legt Dateien nur zu einem ausgestellten Beleg oder einer Abrechnung ab, je Art einmal', async () => {
      const store = open();
      const [draft, doc, statement, later] = [newId(), newId(), newId(), newId()];
      await store.transaction(async (tx) => {
        await tx.insertDocument(draftOf(draft));
        await tx.insertDocument(issuedOf(doc, 'RE-2027-0001'));
        await tx.insertTravelStatement(statementOf(statement, 'FK-2027-0001'));
      });
      const unknownFile = await fileOf(newId());
      await expect(store.transaction((tx) => tx.putFile(unknownFile))).rejects.toThrow();
      const draftFile = await fileOf(draft);
      await expect(store.transaction((tx) => tx.putFile(draftFile))).rejects.toThrow();

      const pdf = await fileOf(doc, 'pdf');
      const xml = await fileOf(doc, 'xml', [4, 5]);
      const statementPdf = await fileOf(statement, 'pdf');
      await store.transaction(async (tx) => {
        await tx.putFile(pdf);
        await tx.putFile(xml);
        await tx.putFile(statementPdf);
      });
      // Eine zweite Datei derselben Art überschreibt die erste nicht.
      const secondPdf = await fileOf(doc, 'pdf', [9, 9]);
      await expect(store.transaction((tx) => tx.putFile(secondPdf))).rejects.toThrow();
      const stored = await store.readFile(doc, 'pdf');
      expect(stored).toMatchObject({
        documentId: doc,
        kind: 'pdf',
        fileName: 'beleg.pdf',
        mimeType: 'application/pdf',
        sha256: pdf.sha256,
      });
      expect(Array.from(stored!.bytes)).toEqual([1, 2, 3]);
      expect(Array.from((await store.readFile(doc, 'xml'))!.bytes)).toEqual([4, 5]);
      expect(Array.from((await store.readFile(statement, 'pdf'))!.bytes)).toEqual([1, 2, 3]);
      expect(await store.readFile(doc, 'xrechnung')).toBeNull();
      expect(
        (await read(store, (tx) => tx.listFileHashes({ documentId: doc })))
          .map((file) => [file.kind, file.sha256])
          .sort(),
      ).toEqual([
        ['pdf', pdf.sha256],
        ['xml', xml.sha256],
      ]);
      expect(await read(store, (tx) => tx.listFileHashes())).toHaveLength(3);

      // Bricht das Ausstellen nach dem Ablegen ab, gilt die Datei nie als Datei des Belegs.
      const laterPdf = await fileOf(later);
      await expect(
        store.transaction(async (tx) => {
          await tx.insertDocument(issuedOf(later, 'RE-2027-0002'));
          await tx.putFile(laterPdf);
          throw new Error('Abbruch nach dem Ablegen');
        }),
      ).rejects.toThrow();
      expect(await store.readFile(later, 'pdf')).toBeNull();
      expect(await read(store, (tx) => tx.getDocument(later))).toBeNull();
      expect(await read(store, (tx) => tx.listFileHashes({ documentId: later }))).toEqual([]);
    });

    it('hält Nummer, Art und Prüfsumme eines ausgestellten Belegs fest', async () => {
      const store = open();
      const [doc, other, cancellation, draft] = [newId(), newId(), newId(), newId()];
      const issued = issuedOf(doc, 'RE-2027-0001');
      await store.transaction(async (tx) => {
        await tx.insertDocument(issued);
        await tx.insertDocument(issuedOf(other, 'RE-2027-0002'));
        await tx.insertDocument(cancellationOf(cancellation, 'RE-2027-0003', doc));
        await tx.insertDocument(draftOf(draft));
      });
      for (const change of [
        { number: 'RE-2027-0099' },
        { kind: 'offer' as const },
        { contentHash: 'e'.repeat(64) },
      ]) {
        await expect(
          store.transaction((tx) => tx.updateDocument({ ...issued, ...change })),
        ).rejects.toThrow();
      }
      await expect(
        store.transaction((tx) =>
          tx.updateDocument({ ...issued, id: newId(), number: 'RE-2027-0098' }),
        ),
      ).rejects.toThrow();
      expect(await read(store, (tx) => tx.getDocument(issued.id))).toEqual(issued);

      // Zahlstatus, Rückzahlung, Zuordnung des Geldes und Versand bleiben änderbar
      // (`MUTABLE` in ../integrity.ts).
      const paid: Document = {
        ...issued,
        status: 'paid',
        paidAt: '2027-02-01',
        refundedAt: '2027-02-05',
        paymentToDocumentId: other,
        paymentToMarkedPaid: true,
        sentAt: NOW,
        sentTo: 'kunde@example.org',
        sendingSince: NOW,
      };
      await store.transaction((tx) => tx.updateDocument(paid));
      expect(await read(store, (tx) => tx.getDocument(issued.id))).toEqual(paid);

      // „Es kam kein Geld" an der stornierten Rechnung: Zahlungstag, Rückzahlung und
      // Zuordnung fallen weg. Der Adapter ersetzt den Stand, statt ihn zusammenzuführen.
      const {
        paidAt: _paid,
        refundedAt: _refunded,
        paymentToDocumentId: _to,
        paymentToMarkedPaid: _marked,
        sendingSince: _sending,
        ...kept
      } = paid;
      const unpaid: Document = {
        ...kept,
        status: 'cancelled',
        cancelledByDocumentId: cancellation,
      };
      await store.transaction((tx) => tx.updateDocument(unpaid));
      const stored = await read(store, (tx) => tx.getDocument(issued.id));
      expect(stored).toEqual(unpaid);
      expect(stored).not.toHaveProperty('paidAt');
      expect(stored).not.toHaveProperty('refundedAt');
      expect(stored).not.toHaveProperty('paymentToDocumentId');
      expect(stored).not.toHaveProperty('paymentToMarkedPaid');

      // Ein Entwurf bekommt beim Ausstellen seine Nummer.
      const finalized = issuedOf(draft, 'RE-2027-0004');
      await store.transaction((tx) => tx.updateDocument(finalized));
      expect(await read(store, (tx) => tx.getDocument(draft))).toEqual(finalized);
    });

    it('löscht nur Entwürfe', async () => {
      const store = open();
      const [doc, draft] = [newId(), newId()];
      await store.transaction(async (tx) => {
        await tx.insertDocument(issuedOf(doc, 'RE-2027-0001'));
        await tx.insertDocument(draftOf(draft));
      });
      await expect(store.transaction((tx) => tx.deleteDraft(doc))).rejects.toThrow();
      await store.transaction((tx) => tx.deleteDraft(draft));
      expect((await read(store, (tx) => tx.listDocuments())).map((entry) => entry.id)).toEqual([
        doc,
      ]);
    });

    it('lässt eine abgerechnete Fahrt, wie sie ist', async () => {
      const { store, advisor } = openPair();
      const refs: TripRefs = { unitId: newId(), fromPlaceId: newId(), toPlaceId: newId() };
      const [open, later, settled, first, second] = [newId(), newId(), newId(), newId(), newId()];
      await advisor.transaction((tx) => tx.upsertBusinessUnit(unitOf(refs.unitId)));
      await store.transaction(async (tx) => {
        await tx.upsertPlace(placeOf(refs.fromPlaceId, 'Hof'));
        await tx.upsertPlace(placeOf(refs.toPlaceId, 'Tierarzt'));
        await tx.upsertTrip(tripOf(open, refs));
        await tx.upsertTrip(tripOf(later, refs));
        await tx.upsertTrip(tripOf(settled, refs));
      });
      // Abrechnen wie der Fachkern: die Abrechnung mit ihren Fahrten, dann die Fahrten darauf.
      await store.transaction(async (tx) => {
        await tx.insertTravelStatement(statementOf(first, 'FK-2027-0001', [tripOf(settled, refs)]));
        await tx.upsertTrip(tripOf(settled, refs, first));
      });
      await expect(
        store.transaction((tx) =>
          tx.upsertTrip({ ...tripOf(settled, refs, first), purpose: 'Anders' }),
        ),
      ).rejects.toThrow();
      await expect(store.transaction((tx) => tx.deleteTrip(settled))).rejects.toThrow();
      expect(await read(store, (tx) => tx.getTrip(settled))).toEqual(tripOf(settled, refs, first));

      // Eine offene Fahrt lässt sich ändern, abrechnen oder löschen.
      const changed = { ...tripOf(open, refs), purpose: 'Nachsorge' };
      await store.transaction((tx) => tx.upsertTrip(changed));
      await store.transaction(async (tx) => {
        await tx.insertTravelStatement(statementOf(second, 'FK-2027-0002', [changed]));
        await tx.upsertTrip({ ...changed, statementId: second });
      });
      await store.transaction((tx) => tx.deleteTrip(later));
      expect(
        Object.fromEntries(
          (await read(store, (tx) => tx.listTrips())).map((trip) => [
            trip.id,
            trip.statementId ?? null,
          ]),
        ),
      ).toEqual({ [open]: second, [settled]: first });
      expect(
        (await read(store, (tx) => tx.listTravelStatements())).map((entry) => entry.number).sort(),
      ).toEqual(['FK-2027-0001', 'FK-2027-0002']);
      expect(await read(store, (tx) => tx.getTravelStatement(second))).toEqual(
        statementOf(second, 'FK-2027-0002', [changed]),
      );
    });

    it('löscht nur offene Fragen', async () => {
      const { store, advisor } = openPair();
      const pending: AdvisorQuestion = {
        id: newId(),
        askedAt: NOW,
        text: 'Gehört das zum Hof?',
      };
      const asked: AdvisorQuestion = {
        id: newId(),
        askedAt: NOW,
        text: 'Ist das Futter absetzbar?',
      };
      const answered: AdvisorQuestion = { ...asked, answer: { text: 'Ja.', at: NOW } };
      // Fragen stellt die Nutzerin, beantwortet werden sie von der betreuenden Stelle.
      await store.transaction(async (tx) => {
        await tx.upsertQuestion(pending);
        await tx.upsertQuestion(asked);
      });
      await advisor.transaction((tx) => tx.upsertQuestion(answered));
      await expect(store.transaction((tx) => tx.deleteQuestion(answered.id))).rejects.toThrow();
      await store.transaction((tx) => tx.deleteQuestion(pending.id));
      expect(await read(store, (tx) => tx.listQuestions())).toEqual([answered]);
    });

    it('lässt an einer Buchung vom Konto, was die Bank gemeldet hat, und ersetzt den Rest', async () => {
      const store = open();
      const doc = newId();
      const booking = bookingOf(newId());
      await store.transaction(async (tx) => {
        await tx.insertDocument(issuedOf(doc, 'RE-2027-0001'));
        await tx.insertBankTransaction(booking);
      });
      const changes: Array<Partial<BankTransaction>> = [
        { bookingDate: '2027-01-03' },
        { valueDate: '2027-01-03' },
        { amountCents: -4600 },
        { counterparty: 'Jemand anders' },
        { counterpartyIban: 'DE02120300000000202051' },
        { purpose: 'Heu' },
        { reversal: true },
        { accountIban: 'DE02120300000000202051' },
        { bankRef: 'A-1' },
        { fingerprint: 'fp-anders' },
      ];
      for (const change of changes) {
        await expect(
          store.transaction((tx) => tx.updateBankTransaction({ ...booking, ...change })),
        ).rejects.toThrow();
      }
      await expect(
        store.transaction((tx) =>
          tx.updateBankTransaction({ ...booking, id: newId(), fingerprint: 'fp-unbekannt' }),
        ),
      ).rejects.toThrow();
      expect(await read(store, (tx) => tx.getBankTransaction(booking.id))).toEqual(booking);

      const resolved: BankTransaction = { ...booking, resolution: { kind: 'private', at: NOW } };
      await store.transaction((tx) => tx.updateBankTransaction(resolved));
      expect(await read(store, (tx) => tx.getBankTransaction(booking.id))).toEqual(resolved);

      // Zuordnung gelöst (`release` in ../bank-service.ts): ohne Zuordnung, mit dem
      // Nein zum Beleg und dem Zeitpunkt des Lösens, an dem eine Rückbuchung ihr
      // Gegenstück erkennt. Der Adapter ersetzt den Stand, statt ihn zusammenzuführen.
      const released: BankTransaction = {
        ...booking,
        declined: [doc],
        releasedAt: '2027-02-03T10:00:00.000Z',
        releasedBy: 'auto',
      };
      await store.transaction((tx) => tx.updateBankTransaction(released));
      const loose = await read(store, (tx) => tx.getBankTransaction(booking.id));
      expect(loose).toEqual(released);
      expect(loose).not.toHaveProperty('resolution');

      // Wieder zugeordnet (`attach`): Das Nein und der Zeitpunkt des Lösens fallen weg.
      const attached: BankTransaction = {
        ...booking,
        resolution: {
          kind: 'invoice',
          refId: doc,
          by: 'user',
          at: '2027-02-04T08:00:00.000Z',
          paid: true,
        },
      };
      await store.transaction((tx) => tx.updateBankTransaction(attached));
      const stored = await read(store, (tx) => tx.getBankTransaction(booking.id));
      expect(stored).toEqual(attached);
      expect(stored).not.toHaveProperty('declined');
      expect(stored).not.toHaveProperty('releasedAt');
      expect(stored).not.toHaveProperty('releasedBy');
    });

    it('hält eigenes Konto, Kennung der Bank und den Verdacht auf eine doppelte Buchung (FP-A7-02)', async () => {
      const store = open();
      const source = {
        accountIban: 'DE02120300000000202051',
        bankRef: 'A-1',
        // Auszüge, die sich überschneiden (`sortArrivals`).
        sourceId: newId(),
        // Womit sie kam: Danach richtet sich, ob zwei Kennungen zwei Buchungen beweisen.
        statementKind: 'camt.052' as const,
      };
      const first: BankTransaction = { ...bookingOf(newId()), ...source };
      const second: BankTransaction = {
        ...bookingOf(newId()),
        ...source,
        bankRef: 'A-2',
        duplicateOf: first.id,
      };
      await store.transaction((tx) => tx.insertBankTransactions([first, second]));
      const current = () => read(store, (tx) => tx.getBankTransaction(second.id));
      expect(await current()).toEqual(second);
      for (const change of [{ accountIban: undefined }, { bankRef: 'A-1' }]) {
        await expect(
          store.transaction((tx) => tx.updateBankTransaction({ ...second, ...change })),
        ).rejects.toThrow();
      }

      // Ja, dieselbe: erledigt, der Verweis bleibt. Nein, zwei Buchungen: Er wird zu
      // `distinctFrom`, damit dieselbe Datei nicht noch einmal fragt (NP-26).
      const resolved: BankTransaction = { ...second, resolution: { kind: 'duplicate', at: NOW } };
      await store.transaction((tx) => tx.updateBankTransaction(resolved));
      expect(await current()).toEqual(resolved);
      const { duplicateOf: _duplicateOf, ...rest } = second;
      const own: BankTransaction = { ...rest, distinctFrom: first.id };
      await store.transaction((tx) => tx.updateBankTransaction(own));
      expect(await current()).toEqual(own);
      expect(await current()).not.toHaveProperty('duplicateOf');
      expect(await read(store, (tx) => tx.findBankTransactions({ by: 'open' }))).toHaveLength(2);
    });

    it('hält Teilzahlungen und Skonto an Rechnung, Beleg und Buchung und nimmt sie zurück (FP-S2-N03)', async () => {
      const store = open();
      const doc: Document = { ...issuedOf(newId(), 'RE-2027-0001') };
      const receipt = await inboundOf(newId(), newId());
      const booking = bookingOf(newId());
      await store.transaction(async (tx) => {
        await tx.insertDocument(doc);
        await tx.insertInbound(receipt);
        await tx.insertBankTransaction(booking);
      });
      const current = async () => ({
        doc: await read(store, (tx) => tx.getDocument(doc.id)),
        receipt: await read(store, (tx) => tx.getInbound(receipt.id)),
        booking: await read(store, (tx) => tx.getBankTransaction(booking.id)),
      });
      const save = (next: { doc: Document; receipt: InboundInvoice; booking: BankTransaction }) =>
        store.transaction(async (tx) => {
          await tx.updateDocument(next.doc);
          await tx.updateInbound(next.receipt);
          await tx.updateBankTransaction(next.booking);
        });
      const link = { kind: 'invoice', refId: doc.id, by: 'user', at: NOW } as const;
      const partPayments = [
        { date: '2027-01-15', cents: 1000 },
        { date: '2027-02-15', cents: 2000 },
      ];
      const parts = {
        // Eine Rate vom Geld einer stornierten Rechnung trägt ein Kennzeichen (TX1-STO-001).
        doc: {
          ...doc,
          partPayments: [
            { date: '2026-12-15', cents: 500, takenOver: true as const },
            ...partPayments,
          ],
        },
        receipt: { ...receipt, partPayments },
        booking: { ...booking, resolution: { ...link, paid: false, part: true as const } },
      };
      await save(parts);
      expect(await current()).toEqual(parts);
      // Eine Teilzahlung bezahlt die Rechnung nicht: Sie hängt weiter an etwas Offenem.
      const unpaid = await read(store, (tx) => tx.findBankTransactions({ by: 'unpaid' }));
      expect(unpaid).toEqual([parts.booking]);

      const closed = {
        // Der Rest nach einer Rückbuchung (`keptCents`) steht nur an stornierten, der Speicher hält ihn überall.
        doc: {
          ...doc,
          status: 'paid' as const,
          paidAt: '2027-02-15',
          discountCents: 90,
          keptCents: 1000,
        },
        receipt: { ...receipt, discountCents: 90 },
        booking: { ...booking, resolution: { ...link, paid: true, discountCents: 90 } },
      };
      await save(closed);
      expect(await current()).toEqual(closed);
      await save({ doc, receipt, booking });
      expect(await current()).toEqual({ doc, receipt, booking });
    });

    it('vermerkt viele Zahlungen und Zuordnungen auf einmal oder keine (FP-A5-03)', async () => {
      const store = open();
      const receipts: InboundStoredFile[] = [];
      const documents = Array.from({ length: 700 }, (_, index) => amountOf(index + 1, 4500, {}));
      const inbound: InboundInvoice[] = [];
      for (let index = 0; index < 3; index += 1) {
        const invoice = await inboundOf(newId(), newId());
        inbound.push({
          ...invoice,
          supplierName: 'Landhandel Beispiel',
          invoiceNumber: `R-${index}`,
          invoiceDate: '2027-01-02',
          grossCents: 4500,
        });
        receipts.push(await inboundFileOf(invoice.id, invoice.files[0]!.id));
      }
      const [fresh, checked, aside] = inbound as [InboundInvoice, InboundInvoice, InboundInvoice];
      Object.assign(checked, { status: 'checked', checkedAt: '2027-01-03T08:00:00.000Z' });
      Object.assign(aside, { status: 'rejected', rejectedAt: NOW });
      const draft = draftOf(newId());
      const bookings = [...documents, fresh, checked].map((item) => ({
        ...bookingOf(newId()),
        amountCents: 'files' in item ? -4500 : 4500,
      }));
      // Eine war schon einmal gelöst, eine andere hat ein Nein: Beides fällt mit der Zuordnung weg.
      const [first, second] = bookings as [BankTransaction, BankTransaction];
      Object.assign(first, { releasedAt: NOW, releasedBy: 'user', declined: [documents[0]!.id] });
      Object.assign(second, { declined: [documents[5]!.id, documents[1]!.id] });
      await store.transaction(async (tx) => {
        for (const doc of [...documents, draft]) await tx.insertDocument(doc);
        for (const invoice of inbound) await tx.insertInbound(invoice);
        for (const file of receipts) await tx.putInboundFile(file);
        await tx.insertBankTransactions(bookings);
      });
      const all = () =>
        read(store, async (tx) => ({
          documents: await tx.findDocuments({ by: 'ids', ids: documents.map(({ id }) => id) }),
          inbound: await tx.findInbound({ by: 'ids', ids: inbound.map(({ id }) => id) }),
          bookings: await tx.findBankTransactions({ by: 'ids', ids: bookings.map(({ id }) => id) }),
        }));
      const before = await all();

      const at = '2027-02-20T08:00:00.000Z';
      const mark = (kind: 'invoice' | 'inbound', id: string, day = 10) =>
        ({ kind, id, paidAt: `2027-02-${day}`, at }) as const;
      const marks = [
        ...documents.map(({ id }, index) => mark('invoice', id, 10 + (index % 10))),
        mark('inbound', fresh.id),
        mark('inbound', checked.id),
      ];
      const attached = bookings.map((entry, index): BankTransaction => {
        const { declined, releasedAt: _at, releasedBy: _by, ...rest }: BankTransaction = entry;
        const { kind, id: refId } = marks[index]!;
        const still = (declined ?? []).filter((id) => id !== refId);
        return {
          ...rest,
          ...(still.length > 0 ? { declined: still } : {}),
          resolution: { kind, refId, by: 'auto', at, paid: true },
        };
      });

      // Einer davon geht nicht: Dann bleibt alles, wie es war.
      for (const wrong of [
        mark('invoice', newId()),
        mark('invoice', draft.id),
        mark('inbound', aside.id),
        marks[0]!,
      ]) {
        await expect(
          store.transaction((tx) => tx.markPaid([...marks.slice(0, 2), wrong])),
        ).rejects.toThrow();
      }
      await expect(
        store.transaction((tx) =>
          tx.updateBankTransactions([attached[2]!, { ...attached[3]!, amountCents: 4600 }]),
        ),
      ).rejects.toThrow();
      expect(await all()).toEqual(before);

      await store.transaction(async (tx) => {
        await tx.markPaid(marks);
        await tx.updateBankTransactions(attached);
        await tx.markPaid([]);
        await tx.updateBankTransactions([]);
      });
      const after = await all();
      expect(after.documents).toEqual(
        before.documents.map((doc) => ({
          ...doc,
          status: 'paid',
          paidAt: marks.find(({ id }) => id === doc.id)!.paidAt,
          updatedAt: at,
        })),
      );
      const paid = { status: 'paid', paidAt: '2027-02-10', updatedAt: at };
      const receiptOf = (id: string) => after.inbound.find((invoice) => invoice.id === id);
      expect(receiptOf(fresh.id)).toEqual({ ...fresh, ...paid, checkedAt: at });
      expect(receiptOf(checked.id)).toEqual({ ...checked, ...paid });
      expect(receiptOf(aside.id)).toEqual(aside);
      expect(new Map(after.bookings.map((entry) => [entry.id, entry]))).toEqual(
        new Map(attached.map((entry) => [entry.id, entry])),
      );
      // Wer an etwas Bezahltem hängt, sucht nichts mehr.
      expect(await read(store, (tx) => tx.findBankTransactions({ by: 'unpaid' }))).toEqual([]);

      // Auch ohne Zuordnung ersetzt der Aufruf den Stand, wie einzeln.
      const private_ = { ...attached[4]!, resolution: { kind: 'private', at } } as BankTransaction;
      const { resolution: _resolution, ...open_ } = attached[5]!;
      await store.transaction((tx) => tx.updateBankTransactions([private_, open_]));
      expect(await read(store, (tx) => tx.getBankTransaction(private_.id))).toEqual(private_);
      expect(await read(store, (tx) => tx.getBankTransaction(open_.id))).toEqual(open_);
    });

    it('findet Buchungen vom Konto gezielt, ohne den ganzen Bestand zu liefern (FP-A7-01)', async () => {
      const store = open();
      const [paid, unpaid] = [newId(), newId()];
      const receipt = await inboundOf(newId(), newId());
      const question: AdvisorQuestion = { id: newId(), askedAt: NOW, text: 'Wozu gehört das?' };
      const at = NOW;
      const entry = (more: Partial<BankTransaction>): BankTransaction => ({
        ...bookingOf(newId()),
        ...more,
      });
      const open1 = entry({ bookingDate: '2027-01-02', amountCents: -4500 });
      const refused = entry({ bookingDate: '2027-01-03', amountCents: 12000, declined: [unpaid] });
      const link = (kind: 'invoice' | 'inbound', refId: string) =>
        ({ resolution: { kind, refId, by: 'user', at, paid: false } }) as const;
      const onPaid = entry({
        bookingDate: '2027-01-04',
        amountCents: 12000,
        ...link('invoice', paid),
      });
      const onUnpaid = entry({
        bookingDate: '2027-01-05',
        amountCents: 5000,
        ...link('invoice', unpaid),
      });
      const onReceipt = entry({
        bookingDate: '2027-01-05',
        amountCents: -900,
        ...link('inbound', receipt.id),
      });
      const asked = entry({
        bookingDate: '2027-01-06',
        resolution: { kind: 'advisor', at, questionId: question.id },
      });
      const back = entry({ bookingDate: '2027-01-07', amountCents: 4500, reversal: true });
      const all = [open1, refused, onPaid, onUnpaid, onReceipt, asked, back];
      await store.transaction(async (tx) => {
        await tx.insertDocument({
          ...issuedOf(paid, 'RE-2027-0001'),
          status: 'paid',
          paidAt: '2027-01-04',
        });
        await tx.insertDocument(issuedOf(unpaid, 'RE-2027-0002'));
        await tx.insertInbound(receipt);
        await tx.upsertQuestion(question);
        // Alle auf einmal, wie nach dem Lesen eines Auszugs.
        await tx.insertBankTransactions(all);
      });

      const found = async (query: BankQuery) =>
        (await read(store, (tx) => tx.findBankTransactions(query))).map((item) => item.id);
      const ids = (...entries: BankTransaction[]) => entries.map((item) => item.id);
      expect(await found({ by: 'open' })).toEqual(ids(open1, refused, back));
      expect(await found({ by: 'advisor' })).toEqual(ids(asked));
      expect((await found({ by: 'unpaid' })).sort()).toEqual(ids(onUnpaid, onReceipt).sort());
      expect(await found({ by: 'reversals' })).toEqual(ids(back));
      // Beide Tage eingeschlossen, auch die ohne eigene Buchung.
      expect((await found({ by: 'period', from: '2027-01-04', to: '2027-01-05' })).sort()).toEqual(
        ids(onPaid, onUnpaid, onReceipt).sort(),
      );
      expect(await found({ by: 'period', from: '2026-12-01', to: '2027-01-02' })).toEqual(
        ids(open1),
      );
      // Mit Vorzeichen: 45,00 € herein ist nicht 45,00 € hinaus.
      expect(await found({ by: 'amounts', amounts: [4500, 12000] })).toEqual(
        ids(refused, onPaid, back),
      );
      expect((await found({ by: 'refs', refIds: [unpaid, receipt.id] })).sort()).toEqual(
        ids(refused, onUnpaid, onReceipt).sort(),
      );
      expect(await found({ by: 'refs', refIds: [] })).toEqual([]);
      expect(await found({ by: 'ids', ids: [back.id, newId(), open1.id, back.id] })).toEqual(
        ids(open1, back),
      );
      expect(await found({ by: 'ids', ids: [] })).toEqual([]);
      expect(await found({ by: 'period', from: '2027-02-01', to: '2027-02-28' })).toEqual([]);
      // Vollständig, nicht nur die Kennung.
      expect(await read(store, (tx) => tx.findBankTransactions({ by: 'reversals' }))).toEqual([
        back,
      ]);

      // Eine lange Frage stückelt der Adapter selbst; sie findet jede Buchung einmal.
      const many = Array.from({ length: 5000 }, (_, index) => index + 1);
      expect(await found({ by: 'amounts', amounts: [...many, 12000] })).toEqual(
        ids(refused, onPaid, onUnpaid, back),
      );
    });

    it('nennt die Zahlen des Kontoauszugs und die zuletzt erledigten Buchungen (FP-A8-03)', async () => {
      const store = open();
      const [first, later] = ['2027-01-20T10:00:00.000Z', '2027-01-21T10:00:00.000Z'];
      const answered = (at: string): BankTransaction['resolution'] => ({ kind: 'private', at });
      const entry = (more: Partial<BankTransaction>): BankTransaction => ({
        ...bookingOf(newId()),
        importedAt: first,
        ...more,
      });
      const nothing = {
        total: 0,
        resolved: 0,
        lastImportAt: null,
        latestBookingDate: null,
        recent: [],
      };
      const summary = (limit: number) => read(store, (tx) => tx.getBankSummary(limit));
      expect(await summary(5)).toEqual(nothing);

      const waiting = entry({ bookingDate: '2027-01-09' });
      const oldest = entry({ bookingDate: '2027-01-05', resolution: answered(first) });
      // Zur selben Zeit beantwortet: die jüngere Buchung zuerst.
      const older = entry({ bookingDate: '2027-01-02', resolution: answered(later) });
      const newer = entry({
        bookingDate: '2027-01-03',
        importedAt: later,
        resolution: answered(later),
      });
      await store.transaction((tx) => tx.insertBankTransactions([oldest, waiting, newer, older]));
      expect(await summary(2)).toEqual({
        total: 4,
        resolved: 3,
        lastImportAt: later,
        latestBookingDate: '2027-01-09',
        recent: [newer, older],
      });
      expect((await summary(0)).recent).toEqual([]);
      expect((await summary(9)).recent).toEqual([newer, older, oldest]);
    });

    it('legt die Buchungen eines Auszugs zusammen an oder keine (FP-A5-03)', async () => {
      const store = open();
      const entries = Array.from({ length: 1200 }, (_, index) => ({
        ...bookingOf(newId()),
        amountCents: -(index + 1),
      }));
      await store.transaction((tx) => tx.insertBankTransactions(entries));
      const stored = await read(store, (tx) => tx.listBankTransactions());
      expect(new Set(stored.map((item) => item.id))).toEqual(new Set(entries.map(({ id }) => id)));
      expect(stored.find((item) => item.id === entries[700]!.id)).toEqual(entries[700]);

      // Eine schon bekannte Buchung: Der ganze Auszug fällt weg.
      const next = { ...bookingOf(newId()), amountCents: -99 };
      const known = { ...entries[0]!, id: newId() };
      await expect(
        store.transaction((tx) => tx.insertBankTransactions([next, known])),
      ).rejects.toThrow();
      await expect(
        store.transaction((tx) => tx.insertBankTransactions([next, { ...next, id: newId() }])),
      ).rejects.toThrow();
      expect(await read(store, (tx) => tx.getBankTransaction(next.id))).toBeNull();
      await store.transaction((tx) => tx.insertBankTransactions([]));
      expect(await read(store, (tx) => tx.listBankTransactions())).toHaveLength(1200);
    });

    it('findet Eingänge gezielt, ohne den ganzen Bestand zu liefern (FP-A7-01)', async () => {
      const store = open();
      const mail = { from: 'post@example.com', subject: 'Rechnung', messageId: '<1@example.com>' };
      // Je Eingang eine eigene Datei; geprüft und bezahlt nur mit vollständigen Angaben.
      const files: InboundStoredFile[] = [];
      const invoiceOf = async (more: Partial<InboundInvoice>): Promise<InboundInvoice> => {
        const base = await inboundOf(newId(), newId());
        const bytes = new Uint8Array([...RECEIPT, files.length]);
        const sha256 = await sha256Hex(bytes);
        const file = { ...base.files[0]!, size: bytes.length, sha256 };
        files.push({ ...(await inboundFileOf(base.id, file.id)), bytes, sha256 });
        return { ...base, files: [file], ...more };
      };
      const full = {
        supplierName: 'Landhandel Beispiel',
        invoiceNumber: '4711',
        invoiceDate: '2027-01-02',
        grossCents: 4500,
        checkedAt: NOW,
      };
      const waiting = await invoiceOf({ source: 'mail', mail, awaitsReading: { attempts: 0 } });
      const checked = await invoiceOf({
        ...full,
        status: 'checked',
        currency: 'USD',
        payableCents: 4000,
        euroCents: 3700,
        iban: 'DE02120300000000202051',
      });
      const early = await invoiceOf({ ...full, status: 'paid', paidAt: '2027-01-10' });
      const late = await invoiceOf({
        ...full,
        status: 'paid',
        paidAt: '2027-01-20',
        partPayments: [{ date: '2027-01-08', cents: 500 }],
      });
      const rejected = await invoiceOf({ status: 'rejected', rejectedAt: NOW });
      await store.transaction(async (tx) => {
        for (const invoice of [waiting, checked, early, late, rejected])
          await tx.insertInbound(invoice);
        for (const file of files) await tx.putInboundFile(file);
      });
      const found = async (query: InboundQuery) =>
        (await read(store, (tx) => tx.findInbound(query))).map((invoice) => invoice.id).sort();
      const ids = (...invoices: InboundInvoice[]) => invoices.map((invoice) => invoice.id).sort();
      expect(await found({ by: 'open' })).toEqual(ids(waiting, checked));
      // Offene immer; bezahlte mit der letzten oder einer Teilzahlung in einem der Zeiträume.
      const payable = async (...days: [start: string, end: string][]) =>
        (
          await found({ by: 'payable', periods: days.map(([start, end]) => ({ start, end })) })
        ).filter((id) => id !== waiting.id && id !== checked.id);
      expect(await found({ by: 'payable', periods: [] })).toEqual(ids(waiting, checked));
      expect(await payable(['2027-01-10', '2027-01-20'])).toEqual(ids(early, late));
      expect(await payable(['2027-01-10', '2027-01-19'])).toEqual(ids(early));
      expect(await payable(['2027-01-11', '2027-01-20'])).toEqual(ids(late));
      expect(await payable(['2027-01-01', '2027-01-08'])).toEqual(ids(late));
      expect(await payable(['2027-01-11', '2027-01-19'])).toEqual([]);
      expect(await payable(['2027-01-01', '2027-01-08'], ['2027-01-10', '2027-01-10'])).toEqual(
        ids(early, late),
      );
      // Dieselben nur mit dem, woran eine Buchung sie erkennt (TX1-BNK-001).
      for (const periods of [[], [{ start: '2027-01-01', end: '2027-01-10' }]]) {
        const [listed, whole] = await read(store, async (tx) => [
          await tx.listPayableInbound(periods),
          await tx.findInbound({ by: 'payable', periods }),
        ]);
        expect(listed).toEqual(whole.map(payableInbound));
      }
      expect(await read(store, (tx) => tx.listPayableInbound([]))).toContainEqual({
        id: checked.id,
        invoiceNumber: '4711',
        currency: 'USD',
        grossCents: 4500,
        payableCents: 4000,
        euroCents: 3700,
        iban: 'DE02120300000000202051',
      });
      expect(await found({ by: 'reading' })).toEqual(ids(waiting));
      expect(await found({ by: 'ids', ids: [rejected.id, newId()] })).toEqual(ids(rejected));
      expect(await found({ by: 'files', sha256: [checked.files[0]!.sha256] })).toEqual(
        ids(checked),
      );
      expect(await found({ by: 'files', sha256: [] })).toEqual([]);
      expect(await found({ by: 'mail', messageId: mail.messageId })).toEqual(ids(waiting));
      // Rechnungsdatum im Zeitraum, beide Tage eingeschlossen; `waiting` und `rejected` haben keines.
      const { invoiceDate } = full;
      expect(await found({ by: 'issued', from: invoiceDate, to: invoiceDate })).toEqual(
        ids(checked, early, late),
      );
      expect(await found({ by: 'issued', from: '2027-01-03', to: '2027-12-31' })).toEqual([]);
      expect(await read(store, (tx) => tx.findInbound({ by: 'reading' }))).toEqual([waiting]);
      // Ein begonnener Leseversuch (FP-A6-08): Nach einem Absturz muss er noch dastehen.
      const begun: InboundInvoice = { ...waiting, awaitsReading: { attempts: 1, running: true } };
      await store.transaction((tx) => tx.updateInbound(begun));
      expect(await read(store, (tx) => tx.findInbound({ by: 'reading' }))).toEqual([begun]);
    });

    it('findet zu Eingängen, was für Hinweise und Kontovorschlag dazugehört (FP-A7-01, TX1-EIN-002)', async () => {
      const { store, advisor } = openPair();
      const accountId = newId();
      await advisor.transaction((tx) =>
        tx.upsertAccount({
          id: accountId,
          name: 'Futter',
          origin: 'advisor',
          sortOrder: 1,
          createdAt: NOW,
        }),
      );
      const at = (hour: number) => `2027-01-05T${String(hour).padStart(2, '0')}:00:00.000Z`;
      const received = async (more: Partial<InboundInvoice>): Promise<InboundInvoice> => ({
        ...(await inboundOf(newId(), newId())),
        supplierName: 'Landhandel Beispiel',
        invoiceNumber: newId(),
        invoiceDate: '2027-01-02',
        grossCents: 4500,
        checkedAt: NOW,
        status: 'checked',
        ...more,
      });
      const iban = 'DE75512108001245126199';
      const asked = await received({
        supplierName: 'Öko-Futter Müller GmbH',
        supplierVatId: 'DE 999 999 999',
        invoiceNumber: 'F-1',
        receivedAt: at(1),
      });
      const others = {
        // Nummer und Name zählen ohne Leer- und Satzzeichen, groß und klein gleich.
        sameNumber: await received({ invoiceNumber: 'f 1', grossCents: 100, receivedAt: at(2) }),
        sameDayAndAmount: await received({ receivedAt: at(3) }),
        otherDay: await received({ invoiceDate: '2027-01-03', receivedAt: at(4) }),
        // Derselbe Lieferant über den Namen, mit derselben Bankverbindung: die beiden jüngsten.
        third: await received({
          supplierName: 'ÖKO FUTTER MÜLLER GMBH',
          iban: 'DE75 5121 0800 1245 1261 99',
          grossCents: 1,
          receivedAt: at(5),
        }),
        second: await received({
          supplierName: 'Öko-Futter Müller GmbH',
          iban,
          grossCents: 2,
          receivedAt: at(6),
        }),
        first: await received({
          supplierName: 'Öko-Futter Müller GmbH',
          iban,
          grossCents: 3,
          receivedAt: at(7),
        }),
        // Derselbe Lieferant über die USt-IdNr., mit Konto.
        withAccount: await received({
          supplierName: 'Futter Müller',
          supplierVatId: 'DE999999999',
          grossCents: 4,
          accountId,
          receivedAt: at(1),
        }),
        withoutBoth: await received({
          supplierName: 'Futter Müller',
          supplierVatId: 'DE999999999',
          grossCents: 5,
          receivedAt: at(8),
        }),
        rejected: await received({
          invoiceNumber: 'F-1',
          status: 'rejected',
          rejectedAt: NOW,
          receivedAt: at(9),
        }),
      };
      const all = [asked, ...Object.values(others)];
      await store.transaction(async (tx) => {
        for (const invoice of all) await tx.insertInbound(invoice);
      });
      const related = (to: readonly InboundInvoice[]) =>
        read(store, (tx) => tx.findInbound({ by: 'related', to: to.map(inboundTraits) }));
      const byId = (invoices: readonly InboundInvoice[]) =>
        [...invoices].sort((a, b) => (a.id < b.id ? -1 : 1));
      const expected = byId([
        asked,
        others.sameNumber,
        others.sameDayAndAmount,
        others.second,
        others.first,
        others.withAccount,
      ]);
      expect(byId(await related([asked]))).toEqual(expected);
      expect(await related([])).toEqual([]);
      // Zu jedem Eingang dasselbe wie die Bezugsfunktion über den ganzen Bestand.
      const stock = await read(store, (tx) => tx.listInbound());
      for (const invoice of all)
        expect(byId(await related([invoice]))).toEqual(
          byId(relatedInbound(stock, [inboundTraits(invoice)])),
        );
      expect(byId(await related(all))).toEqual(byId(relatedInbound(stock, all.map(inboundTraits))));
    });

    it('liefert Eingänge seitenweise nach Stand, Betrieb und Lieferant (FP-A8-03, TX1-LST-001)', async () => {
      const { store, advisor } = openPair();
      const [hof, other] = [newId(), newId()];
      await advisor.transaction(async (tx) => {
        await tx.upsertBusinessUnit(unitOf(hof));
        await tx.upsertBusinessUnit(unitOf(other));
      });
      const full = {
        invoiceNumber: '1',
        invoiceDate: '2027-01-02',
        grossCents: 100,
        checkedAt: NOW,
      };
      const ids: string[] = [];
      const add = async (more: Partial<InboundInvoice>) => {
        const day = String(ids.length + 1).padStart(2, '0');
        const invoice = {
          ...(await inboundOf(newId(), newId())),
          receivedAt: `2027-01-${day}T08:00:00.000Z`,
          ...more,
        };
        ids.push(invoice.id);
        await store.transaction((tx) => tx.insertInbound(invoice));
      };
      const handedOver = { at: NOW };
      await add({ supplierName: 'Öle Beispiel' }); // 0: neu, ohne Betrieb
      await add({ ...full, supplierName: 'Landhandel', status: 'checked', businessUnitId: hof }); // 1
      await add({ ...full, supplierName: 'HUFÖL', status: 'paid', paidAt: NOW.slice(0, 10) }); // 2
      await add({ status: 'rejected', rejectedAt: NOW, handedOver }); // 3
      await add({ handedOver, businessUnitId: other }); // 4
      const page = async (selection: Partial<InboundSelection> = {}) => {
        const slice = await read(store, (tx) =>
          tx.listInboundPage({ offset: 0, limit: 10, ...selection }),
        );
        return [slice.invoices.map((invoice) => ids.indexOf(invoice.id)), slice.total];
      };
      // Neueste zuerst; ohne Stand alles außer Aussortiertem.
      expect(await page()).toEqual([[4, 2, 1, 0], 4]);
      expect(await page({ offset: 1, limit: 2 })).toEqual([[2, 1], 4]);
      expect(await page({ limit: 0 })).toEqual([[], 4]);
      expect(await page({ state: 'open' })).toEqual([[4, 1, 0], 3]);
      expect(await page({ state: 'paid' })).toEqual([[2], 1]);
      expect(await page({ state: 'rejected' })).toEqual([[3], 1]);
      expect(await page({ state: 'handedOver' })).toEqual([[4], 1]);
      expect(await page({ businessUnitId: hof })).toEqual([[2, 1, 0], 3]);
      expect(await page({ text: ' öl ' })).toEqual([[2, 0], 2]);
      expect(await page({ text: '%' })).toEqual([[], 0]);
    });

    it('lässt die Dateien eines Eingangs, wie sie sind, und löscht nur Aussortiertes', async () => {
      const store = open();
      const fileId = newId();
      const invoice = await inboundOf(newId(), fileId);
      const file = await inboundFileOf(invoice.id, fileId);
      await store.transaction((tx) => tx.insertInbound(invoice));
      const stray = await inboundFileOf(newId(), newId());
      await expect(store.transaction((tx) => tx.putInboundFile(stray))).rejects.toThrow();
      await store.transaction((tx) => tx.putInboundFile(file));
      await expect(store.transaction((tx) => tx.putInboundFile(file))).rejects.toThrow();
      expect(Array.from((await store.readInboundFile(invoice.id, fileId))!.bytes)).toEqual(RECEIPT);

      await expect(
        store.transaction((tx) => tx.updateInbound({ ...invoice, files: [] })),
      ).rejects.toThrow();
      await expect(
        store.transaction((tx) => tx.updateInbound({ ...invoice, id: newId() })),
      ).rejects.toThrow();
      const checked: InboundInvoice = { ...invoice, status: 'checked', checkedAt: NOW };
      await store.transaction((tx) => tx.updateInbound(checked));
      expect(await read(store, (tx) => tx.getInbound(invoice.id))).toEqual(checked);

      await expect(store.transaction((tx) => tx.deleteInbound(invoice.id))).rejects.toThrow();
      expect(await store.readInboundFile(invoice.id, fileId)).not.toBeNull();
      await store.transaction((tx) =>
        tx.updateInbound({ ...checked, status: 'rejected', rejectedAt: NOW }),
      );
      await store.transaction((tx) => tx.deleteInbound(invoice.id));
      expect(await read(store, (tx) => tx.getInbound(invoice.id))).toBeNull();
      expect(await store.readInboundFile(invoice.id, fileId)).toBeNull();
    });

    it('sortiert Kunden deutsch: Umlaute beim Grundbuchstaben, groß und klein gleich', async () => {
      const store = open();
      const names = [
        'Zimmermann',
        'Ökohof Lindenblatt',
        'ärztehaus Mitte',
        'Bauer',
        'Übermuth Reitstall',
        'oberhof',
      ];
      await store.transaction(async (tx) => {
        for (const [index, name] of names.entries())
          await tx.upsertCustomer(customerOf(name, index + 1));
      });
      expect(
        (await read(store, (tx) => tx.listCustomers())).map((customer) => customer.name),
      ).toEqual([
        'ärztehaus Mitte',
        'Bauer',
        'oberhof',
        'Ökohof Lindenblatt',
        'Übermuth Reitstall',
        'Zimmermann',
      ]);
    });

    it('liefert Kunden seitenweise, ohne die stillgelegten, mit Suche in Name, Ansprechperson, Projekt, Ort und Nummer', async () => {
      const store = open();
      const empty = await read(store, (tx) => tx.listCustomerPage({ offset: 0, limit: 50 }));
      expect(empty).toEqual({ customers: [], total: 0, all: 0 });
      const names = ['Zimmermann', 'Ökohof Muster', 'Bauer', 'ärztehaus Mitte', 'oberhof'];
      await store.transaction(async (tx) => {
        for (const [index, name] of names.entries())
          await tx.upsertCustomer({
            ...customerOf(name, index + 1),
            ...(name === 'Bauer' ? { city: 'Üblingen', contactName: 'Änne Beispiel' } : {}),
            ...(name === 'oberhof'
              ? { projects: [{ id: newId(), label: 'Öffentliche Begleitung', archived: false }] }
              : {}),
          });
        await tx.upsertCustomer({ ...customerOf('Adler', 9), archived: true });
      });
      const page = async (text: string | undefined, offset: number, limit = 2) => {
        const slice = await read(store, (tx) =>
          tx.listCustomerPage({ ...(text === undefined ? {} : { text }), offset, limit }),
        );
        return [slice.customers.map((customer) => customer.name), slice.total, slice.all];
      };
      expect(await page(undefined, 0)).toEqual([['ärztehaus Mitte', 'Bauer'], 5, 5]);
      expect(await page(undefined, 2)).toEqual([['oberhof', 'Ökohof Muster'], 5, 5]);
      expect(await page(undefined, 4)).toEqual([['Zimmermann'], 5, 5]);
      expect(await page(undefined, 6)).toEqual([[], 5, 5]);
      expect(await page(' ÖKO ', 0)).toEqual([['Ökohof Muster'], 1, 5]);
      expect(await page('üblingen', 0)).toEqual([['Bauer'], 1, 5]);
      expect(await page('änne', 0)).toEqual([['Bauer'], 1, 5]);
      expect(await page('öffentliche b', 0)).toEqual([['oberhof'], 1, 5]);
      expect(await page('k-0005', 0)).toEqual([['oberhof'], 1, 5]);
      // Keine Platzhalter: Prozent und Unterstrich sind gewöhnliche Zeichen.
      expect(await page('%', 0)).toEqual([[], 0, 5]);
      expect(await page('_', 0)).toEqual([[], 0, 5]);
      // Gespeichert ist der ganze Kunde, nicht nur, was die Zeile zeigt.
      const [first] = await read(store, (tx) => tx.listCustomers()).then((all) => all.slice(1));
      const { customers } = await read(store, (tx) => tx.listCustomerPage({ offset: 0, limit: 1 }));
      expect(customers).toEqual([first]);

      // Gezielt nach Kennung, auch stillgelegte; jeder einmal, Unbekanntes fehlt (FP-A8-03).
      const known = await read(store, (tx) => tx.listCustomers());
      const [adler, bauer] = ['Adler', 'Bauer'].map((name) => known.find((c) => c.name === name)!);
      const byIds = async (ids: string[]) =>
        (await read(store, (tx) => tx.findCustomers({ by: 'ids', ids }))).sort((a, b) =>
          a.name < b.name ? -1 : 1,
        );
      expect(await byIds([bauer!.id, newId(), adler!.id, bauer!.id])).toEqual([adler, bauer]);
      expect(await byIds([])).toEqual([]);
      const many = Array.from({ length: 500 }, () => newId());
      expect(await byIds([...many, bauer!.id])).toEqual([bauer]);
    });

    it('liefert Belege seitenweise nach Art, Stand, Jahr und Betrieb, mit den Zahlen dazu', async () => {
      const { store, advisor } = openPair();
      const today = '2027-01-29';
      const [hof, other] = [newId(), newId()];
      await advisor.transaction(async (tx) => {
        await tx.upsertBusinessUnit(unitOf(hof));
        await tx.upsertBusinessUnit(unitOf(other));
      });
      const at = (minute: number) => `2027-01-29T08:${String(minute).padStart(2, '0')}:00.000Z`;
      const line = (businessUnitId: string): Document['lines'][number] => ({
        id: newId(),
        catalogItemId: null,
        businessUnitId,
        name: 'Beispielleistung',
        quantity: 1,
        unit: 'C62',
        unitPriceCents: 1000,
        vat: { kind: 'taxable', ratePercent: 19 },
      });
      const issued = (number: string, year: number, minute: number): Document => ({
        ...issuedOf(newId(), number),
        issueDate: `${year}-01-10`,
        dueDate: `${year}-01-24`,
        lines: [line(hof)],
        updatedAt: at(minute),
      });
      const overdue = issued('RE-2027-0001', 2027, 1);
      const open2027 = { ...issued('RE-2027-0002', 2027, 9), dueDate: today, lines: [line(other)] };
      const paid = {
        ...issued('RE-2026-0001', 2026, 7),
        status: 'paid' as const,
        paidAt: '2026-01-20',
      };
      const cancelled = { ...issued('RE-2026-0002', 2026, 3), status: 'cancelled' as const };
      const cancellation: Document = {
        ...cancellationOf(newId(), 'ST-2027-0001', cancelled.id),
        issueDate: '2027-01-11',
        dueDate: null,
        lines: [line(hof)],
        updatedAt: at(4),
      };
      // Ohne gewähltes Datum trägt ein Entwurf den Tag von heute, mit gewähltem dieses.
      const draft = { ...draftOf(newId()), issueDate: '2026-12-30', updatedAt: at(5) };
      const dated = {
        ...draftOf(newId()),
        issueDate: '2026-12-31',
        issueDateChosen: true as const,
        lines: [line(hof), line(other)],
        updatedAt: at(6),
      };
      const offer: Document = {
        ...issued('AN-2025-0001', 2025, 8),
        kind: 'offer',
        status: 'accepted',
        dueDate: null,
        validUntil: '2025-02-10',
      };
      const all = [overdue, open2027, paid, cancelled, cancellation, draft, dated, offer];
      await store.transaction(async (tx) => {
        for (const doc of all) await tx.insertDocument(doc);
      });

      const invoices = ['invoice', 'cancellation'] as const;
      const page = (selection: Partial<Parameters<StoreTx['listDocumentPage']>[0]>) =>
        read(store, (tx) =>
          tx.listDocumentPage({ kinds: invoices, today, offset: 0, limit: 50, ...selection }),
        );
      const ids = async (selection: Parameters<typeof page>[0]) =>
        (await page(selection)).documents.map((doc) => doc.id);

      expect(await page({})).toMatchObject({
        documents: [open2027, paid, dated, draft, cancellation, cancelled, overdue].map(
          ({ id, updatedAt }) => ({ id, updatedAt }),
        ),
        counts: { all: 7, open: 2, overdue: 1, done: 1, draft: 2 },
        years: [2027, 2026],
      });
      // Ein ganzer Beleg, wie er gespeichert ist.
      expect((await page({ state: 'done' })).documents).toEqual([paid]);
      expect(await ids({ offset: 2, limit: 3 })).toEqual([dated.id, draft.id, cancellation.id]);
      expect(await ids({ offset: 7 })).toEqual([]);
      expect(await ids({ state: 'open' })).toEqual([open2027.id, overdue.id]);
      expect(await ids({ state: 'overdue' })).toEqual([overdue.id]);
      expect(await ids({ state: 'draft' })).toEqual([dated.id, draft.id]);
      // Die Zahlen gelten dem Jahr, die Jahre dem ganzen Bestand.
      expect(await page({ year: 2027, state: 'draft' })).toMatchObject({
        documents: [{ id: draft.id }],
        counts: { all: 4, open: 2, overdue: 1, done: 0, draft: 1 },
        years: [2027, 2026],
      });
      expect(await page({ year: 1999 })).toEqual({
        documents: [],
        counts: { all: 0, open: 0, overdue: 0, done: 0, draft: 0 },
        years: [2027, 2026],
      });
      // Ein Betrieb: Belege mit seiner Position und Belege ohne Positionen.
      expect(await page({ businessUnitId: other })).toMatchObject({
        documents: [{ id: open2027.id }, { id: dated.id }, { id: draft.id }],
        counts: { all: 3, open: 1, overdue: 0, done: 0, draft: 2 },
        years: [2027, 2026],
      });
      expect(await page({ kinds: ['offer'] })).toMatchObject({
        documents: [{ id: offer.id }],
        counts: { all: 1, open: 0, overdue: 0, done: 1, draft: 0 },
        years: [2025],
      });
      // Suche in Belegnummer und Kundennamen; ohne Abschrift zählt der Name von heute.
      const buyer = customerOf('Ökohof Muster', 1);
      const named = { ...draftOf(newId()), customerId: buyer.id, updatedAt: at(11) };
      const written: Document = {
        ...issued('RE-2025-0009', 2025, 10),
        customerId: buyer.id,
        customerSnapshot: {
          kind: 'private',
          number: 'K-0001',
          name: 'Familie Öko',
          street: 'Weg 1',
          postalCode: '12345',
          city: 'Musterdorf',
          countryIso: 'DE',
        },
      };
      await store.transaction(async (tx) => {
        await tx.upsertCustomer(buyer);
        for (const doc of [named, written]) await tx.insertDocument(doc);
      });
      expect(await page({ text: ' öko ' })).toMatchObject({
        documents: [{ id: named.id }, { id: written.id }],
        counts: { all: 2, open: 1, overdue: 1, done: 0, draft: 1 },
        years: [2027, 2025],
      });
      expect(await ids({ text: 'ökohof' })).toEqual([named.id]);
      expect(await ids({ text: 're-2027' })).toEqual([open2027.id, overdue.id]);
      expect(await ids({ text: 're-2027', state: 'overdue' })).toEqual([overdue.id]);
      expect(await ids({ text: '%' })).toEqual([]);
    });

    it('liefert je Kunde und Projekt die zuletzt geänderten Rechnungen (FP-A8-03, TX1-TAG-001)', async () => {
      const store = open();
      const [buyer, other] = [customerOf('Familie Muster', 1), customerOf('Beispiel GmbH', 2)];
      const [aaa, bbb] = [newId(), newId()].sort();
      const doc = (id: string, day: number, patch: Partial<Document> = {}): Document =>
        ({
          ...draftOf(id),
          customerId: buyer.id,
          updatedAt: `2027-01-${String(day).padStart(2, '0')}T09:00:00.000Z`,
          ...patch,
        }) as Document;
      const project = { projectId: newId() };
      const [old, second, inProject, offer, foreign, nobody] = Array.from({ length: 6 }, newId);
      const all = [
        doc(bbb!, 12),
        doc(old!, 10),
        doc(aaa!, 12),
        doc(second!, 9, { customerId: other.id }),
        doc(inProject!, 1, project),
        doc(offer!, 20, { kind: 'offer' }),
        doc(foreign!, 8, { customerId: other.id }),
        doc(nobody!, 21, { customerId: null }),
      ];
      await store.transaction(async (tx) => {
        for (const customer of [buyer, other]) await tx.upsertCustomer(customer);
        for (const entry of all) await tx.insertDocument(entry);
      });
      const latest = async (customerIds: string[], each: number) =>
        (await read(store, (tx) => tx.findDocuments({ by: 'latest', customerIds, each }))).map(
          ({ id }) => id,
        );
      // In der Reihenfolge von `listDocuments`; zur selben Zeit zählt die Kennung.
      expect(await latest([buyer.id], 1)).toEqual([aaa, inProject]);
      expect(await latest([buyer.id], 2)).toEqual([bbb, aaa, inProject]);
      expect(await latest([buyer.id, other.id, newId()], 9)).toEqual([
        ...[bbb, old, aaa, second, inProject, foreign],
      ]);
      expect(await latest([], 9)).toEqual([]);
    });

    it('liefert den ganzen Bestand auch in Blöcken, jeden Eintrag einmal (FP-A8-03, TX1-LST-001)', async () => {
      const store = open();
      const [doc, other] = [newId(), newId()];
      const documents = [issuedOf(doc, 'RE-2027-0001'), issuedOf(other, 'RE-2027-0002')];
      documents.push(...Array.from({ length: 5 }, () => draftOf(newId())));
      const files = [await fileOf(doc), await fileOf(doc, 'xml'), await fileOf(other)];
      await store.transaction(async (tx) => {
        for (const entry of documents) await tx.insertDocument(entry);
        for (const file of files) await tx.putFile(file);
        for (const [index, documentId] of [doc, null, other, doc, null].entries())
          await tx.appendAudit({
            at: NOW,
            action: `test:${index}`,
            documentId,
            hash: `h${index}`,
            prevHash: null,
            detail: '{}',
          });
        for (const year of [2026, 2027, 2027]) await tx.nextNumber('travel', year);
        await tx.nextNumber('invoice', 2027);
      });
      /** Block für Block, bis keiner mehr kommt. */
      const walk = async <T, K>(
        read: (after: K | null) => Promise<T[]>,
        keyOf: (entry: T) => K,
      ): Promise<K[]> => {
        const keys: K[] = [];
        for (;;) {
          const block = await read(keys.at(-1) ?? null);
          expect(block.length).toBeLessThanOrEqual(3);
          if (block.length === 0) return keys;
          keys.push(...block.map(keyOf));
        }
      };
      const ids = await walk(
        (after: string | null) => read(store, (tx) => tx.listDocumentBlock({ after, limit: 3 })),
        (entry) => entry.id,
      );
      expect(ids).toEqual(documents.map((entry) => entry.id).sort());
      const all = await read(store, (tx) => tx.listAudit());
      expect(
        await walk(
          (after: number | null) => read(store, (tx) => tx.listAuditBlock({ after, limit: 3 })),
          (entry) => entry.seq,
        ),
      ).toEqual(all.map((entry) => entry.seq));
      expect(await read(store, (tx) => tx.listAuditBlock({ after: null, limit: 1 }))).toEqual([
        all[0],
      ]);

      // Gezielt zu einigen Belegen, das Protokoll nach `seq`.
      expect(await read(store, (tx) => tx.findAudit([doc, newId()]))).toEqual([all[0], all[3]]);
      expect(await read(store, (tx) => tx.findAudit([other, doc]))).toHaveLength(3);
      expect(await read(store, (tx) => tx.findAudit([]))).toEqual([]);
      const hashes = async (documentIds: string[]) =>
        (await read(store, (tx) => tx.listFileHashes({ documentIds })))
          .map(({ documentId, kind }) => [documentId, kind])
          .sort();
      expect(await hashes([doc, newId()])).toEqual([
        [doc, 'pdf'],
        [doc, 'xml'],
      ]);
      expect(await hashes([doc, other])).toHaveLength(3);
      expect(await hashes([])).toEqual([]);
      expect(await read(store, (tx) => tx.listLastNumbers())).toMatchObject({
        'travel:2026': 1,
        'travel:2027': 2,
        'invoice:2027': 1,
      });
    });

    it('findet Belege gezielt, ohne den ganzen Bestand zu liefern (FP-A8-03, TX1-LST-001)', async () => {
      const store = open();
      const buyer = customerOf('Familie Muster', 1);
      const projectId = newId();
      const project = { projectId, project: { label: 'Begleitung Muster' } };
      const paidOn = { status: 'paid' as const, paidAt: '2027-01-20' };
      const sent = { ...issuedOf(newId(), 'RE-2027-0001'), ...paidOn, sentAt: NOW };
      const first: Document = {
        ...issuedOf(newId(), 'RE-2027-0002'),
        status: 'cancelled',
        paidAt: '2027-01-15',
        customerId: buyer.id,
      };
      const storno = cancellationOf(newId(), 'ST-2027-0001', first.id);
      const rewritten = {
        ...issuedOf(newId(), 'RE-2027-0003'),
        ...project,
        customerId: buyer.id,
        replacesDocumentId: first.id,
      };
      // Zurückgezahlt oder einer anderen Rechnung zugeordnet: Über dieses Geld ist entschieden.
      const refunded = { ...first, id: newId(), number: 'RE-2027-0004', refundedAt: '2027-01-21' };
      const assigned = { ...first, id: newId(), number: 'RE-2027-0005', customerId: null };
      const target = { ...assigned, paymentToDocumentId: sent.id };
      const early = { ...issuedOf(newId(), 'RE-2026-0001'), issueDate: '2026-11-30' };
      const draft = { ...draftOf(newId()), ...project };
      const offer: Document = {
        ...issuedOf(newId(), 'AN-2027-0001'),
        ...project,
        kind: 'offer',
        customerId: buyer.id,
        dueDate: null,
        validUntil: '2027-02-28',
      };
      const offerDraft: Document = { ...draftOf(newId()), kind: 'offer' };
      const all = [
        ...[sent, first, storno, rewritten, refunded, target, early, draft],
        ...[offer, offerDraft],
      ];
      await store.transaction(async (tx) => {
        await tx.upsertCustomer(buyer);
        for (const doc of all) await tx.insertDocument(doc);
      });

      type Query = Parameters<StoreTx['findDocuments']>[0];
      const found = (query: Query) => read(store, (tx) => tx.findDocuments(query));
      // Vollständig und in der Reihenfolge von `listDocuments`.
      expect(await found({ by: 'ids', ids: [offer.id, sent.id, newId(), sent.id] })).toEqual([
        sent,
        offer,
      ]);
      const ids = async (query: Query) => (await found(query)).map((doc) => doc.id);
      expect(await ids({ by: 'drafts' })).toEqual([draft.id]);
      expect(await ids({ by: 'projects', projectIds: [projectId, newId()] })).toEqual([
        rewritten.id,
        draft.id,
      ]);
      expect(await ids({ by: 'customer', customerId: buyer.id })).toEqual([
        first.id,
        rewritten.id,
        refunded.id,
      ]);
      expect(await ids({ by: 'rewrites', ids: [first.id] })).toEqual([rewritten.id]);
      expect(await ids({ by: 'paymentTo', ids: [sent.id] })).toEqual([target.id]);
      expect(await ids({ by: 'moneyOpen' })).toEqual([first.id]);
      expect(await ids({ by: 'unsent', since: '2027-01-29' })).toEqual([storno.id, rewritten.id]);
      expect(await ids({ by: 'unsent', since: '2026-11-30' })).toEqual([
        storno.id,
        rewritten.id,
        early.id,
      ]);
      expect(await ids({ by: 'unsent', since: '2027-01-30' })).toEqual([]);
      // Alles mit Nummer und Belegdatum im Zeitraum, beide Tage eingeschlossen.
      expect(await ids({ by: 'issued', from: '2026-11-30', to: '2027-01-28' })).toEqual([early.id]);
      expect(await ids({ by: 'issued', from: '2027-01-29', to: '2027-01-29' })).toEqual(
        [sent, first, storno, rewritten, refunded, target, offer].map(({ id }) => id),
      );

      // Offene immer; bezahlte mit der letzten oder einer Teilzahlung in einem der Zeiträume.
      const partly: Document = {
        ...issuedOf(newId(), 'RE-2027-0006'),
        status: 'paid',
        paidAt: '2027-03-05',
        partPayments: [{ date: '2027-02-05', cents: 100 }],
        totals: { lines: [], groups: [], netCents: 336, vatCents: 64, grossCents: 400 },
      };
      await store.transaction((tx) => tx.insertDocument(partly));
      const day = (start: string, end = start) => ({ start, end });
      const payable = (...periods: ReturnType<typeof day>[]) => ids({ by: 'payable', periods });
      expect(await payable()).toEqual([rewritten.id, early.id]);
      expect(await payable(day('2027-01-20'))).toEqual([sent.id, rewritten.id, early.id]);
      expect(await payable(day('2027-02-01', '2027-02-05'))).toEqual([
        rewritten.id,
        early.id,
        partly.id,
      ]);
      expect(await payable(day('2027-02-06', '2027-03-04'))).toEqual([rewritten.id, early.id]);
      expect(
        await payable(day('2027-03-05', '2027-03-31'), day('2027-01-19', '2027-01-21')),
      ).toEqual([sent.id, rewritten.id, early.id, partly.id]);
      // Dieselben nur mit dem, woran eine Buchung sie erkennt (TX1-BNK-001).
      for (const periods of [[], [day('2027-02-01', '2027-02-05'), day('2027-01-20')]]) {
        const listed = await read(store, (tx) => tx.listPayableInvoices(periods));
        expect(listed).toEqual((await found({ by: 'payable', periods })).map(payableInvoice));
      }
      expect(await read(store, (tx) => tx.listPayableInvoices([day('2027-02-05')]))).toContainEqual(
        {
          id: partly.id,
          number: 'RE-2027-0006',
          partPayments: [{ date: '2027-02-05', cents: 100 }],
          totals: { grossCents: 400 },
        },
      );

      for (const empty of [
        { by: 'ids', ids: [] },
        { by: 'projects', projectIds: [] },
        { by: 'rewrites', ids: [] },
        { by: 'paymentTo', ids: [] },
      ] satisfies Query[]) {
        expect(await ids(empty), empty.by).toEqual([]);
      }
      // Eine lange Frage stückelt der Adapter selbst; sie findet jeden Beleg einmal.
      const many = [first.id, ...Array.from({ length: 3000 }, newId), storno.id, first.id];
      expect(await ids({ by: 'ids', ids: many })).toEqual([first.id, storno.id]);
    });

    it('liefert Anfang, Zahlen und Summen der Übersicht, auf Wunsch für einen Betrieb (FP-A8-03)', async () => {
      const { store, advisor } = openPair();
      const today = '2027-01-29';
      const [hof, other] = [newId(), newId()];
      await advisor.transaction(async (tx) => {
        await tx.upsertBusinessUnit(unitOf(hof));
        await tx.upsertBusinessUnit(unitOf(other));
      });
      const nothing = {
        openInvoices: [],
        openOffers: [],
        drafts: [],
        oldestDraft: null,
        counts: {
          openInvoices: 0,
          overdueInvoices: 0,
          openOffers: 0,
          drafts: 0,
          issuedInvoices: 0,
        },
      };
      const overview = (businessUnitId?: string, limit = 2) =>
        read(store, (tx) =>
          tx.getDocumentOverview({ today, limit, ...(businessUnitId ? { businessUnitId } : {}) }),
        );
      const sums = (businessUnitId?: string) =>
        read(store, (tx) =>
          tx.sumInvoices({
            paidFrom: '2027-01-01',
            paidTo: '2027-12-31',
            ...(businessUnitId ? { businessUnitId } : {}),
          }),
        );
      expect(await overview()).toEqual(nothing);
      expect(await sums()).toEqual({ openCents: 0, paidCents: 0, mixed: [] });

      const invoice = (index: number, cents: number, more: Partial<Document>) =>
        amountOf(index, cents, { lines: [line(hof)], ...more });
      const paid = (paidAt: string) => ({ status: 'paid' as const, paidAt });
      const late = invoice(1, 100, { dueDate: '2027-02-20' });
      const overdue = invoice(2, 200, { dueDate: '2027-01-28' });
      const dueToday = invoice(3, 400, { dueDate: today, lines: [line(other)] });
      const shared = invoice(4, 800, { dueDate: '2027-03-01', lines: [line(hof), line(other)] });
      const undated = invoice(5, 1600, { dueDate: null });
      const first = invoice(6, 3200, paid('2027-01-01'));
      const last = invoice(7, 6400, { ...paid('2027-12-31'), lines: [line(other)] });
      const before = invoice(8, 12800, paid('2026-12-31'));
      const sharedPaid = invoice(9, 25600, {
        ...paid('2027-01-20'),
        lines: [line(other), line(hof)],
      });
      const cancelled = invoice(10, 51200, { status: 'cancelled', paidAt: '2027-01-20' });
      const at = (minute: number) => `2027-01-29T08:0${minute}:00.000Z`;
      const draft = (minute: number, more: Partial<Document> = {}): Document => ({
        ...draftOf(newId()),
        updatedAt: at(minute),
        ...more,
      });
      const oldest = draft(1, { lines: [line(hof)] });
      const empty = draft(2);
      const offerDraft = draft(3, { kind: 'offer', lines: [line(other)] });
      const offer = (index: number, minute: number): Document => ({
        ...invoice(20 + index, 100, { kind: 'offer', dueDate: null, updatedAt: at(minute) }),
        number: `AN-2027-000${index}`,
      });
      const offers = [offer(1, 4), offer(2, 6), offer(3, 5)];
      await store.transaction(async (tx) => {
        for (const doc of [
          ...[late, overdue, dueToday, shared, undated, first, last, before, sharedPaid],
          ...[cancelled, oldest, empty, offerDraft, ...offers],
        ])
          await tx.insertDocument(doc);
      });

      expect(await overview()).toEqual({
        openInvoices: [overdue, dueToday],
        openOffers: [offers[1], offers[2]],
        drafts: [offerDraft, empty],
        oldestDraft: oldest,
        counts: {
          openInvoices: 5,
          overdueInvoices: 1,
          openOffers: 3,
          drafts: 3,
          issuedInvoices: 10,
        },
      });
      // Ohne Fälligkeit ganz hinten.
      expect((await overview(undefined, 9)).openInvoices.map((doc) => doc.number)).toEqual(
        [overdue, dueToday, late, shared, undated].map((doc) => doc.number),
      );
      // Ein Betrieb: Belege mit seiner Position und Belege ohne Positionen.
      expect(await overview(other)).toEqual({
        openInvoices: [dueToday, shared],
        openOffers: [],
        drafts: [offerDraft, empty],
        oldestDraft: empty,
        counts: {
          openInvoices: 2,
          overdueInvoices: 0,
          openOffers: 0,
          drafts: 2,
          issuedInvoices: 4,
        },
      });
      // Für die Einrichtung genügen die Zahlen.
      expect(await overview(undefined, 0)).toMatchObject({
        openInvoices: [],
        counts: { openInvoices: 5, issuedInvoices: 10 },
      });

      expect(await sums()).toEqual({
        openCents: 100 + 200 + 400 + 800 + 1600,
        paidCents: 3200 + 6400 + 25600,
        mixed: [],
      });
      // Was auch ein anderer Betrieb trägt, zählt nicht mit, sondern kommt als Beleg.
      const ofHof = await sums(hof);
      expect(ofHof).toMatchObject({ openCents: 100 + 200 + 1600, paidCents: 3200 });
      expect(new Set(ofHof.mixed.map((doc) => doc.id))).toEqual(
        new Set([shared.id, sharedPaid.id]),
      );
      expect(ofHof.mixed.find((doc) => doc.id === shared.id)).toEqual(shared);
      expect(await sums(other)).toMatchObject({ openCents: 400, paidCents: 6400 });
    });

    it('summiert Zahlungen nach ihrem Tag und Offenes ohne Teilzahlungen (FP-S2-N03, TX1-KTO-001)', async () => {
      const { store, advisor } = openPair();
      const [hof, other] = [newId(), newId()];
      const invoice = (index: number, cents: number, more: Partial<Document>) =>
        amountOf(index, cents, { lines: [line(hof)], ...more });
      const paid = (paidAt: string) => ({ status: 'paid' as const, paidAt });
      const parts = (...entries: [date: string, cents: number][]) => ({
        partPayments: entries.map(([date, cents]) => ({ date, cents })),
      });
      const both = { lines: [line(hof), line(other)] };
      // Offen: Eine Rate kam im Jahr, eine am letzten Tag davor.
      const open = invoice(1, 10000, parts(['2026-12-31', 100], ['2027-01-01', 2000]));
      // Bezahlt mit Skonto: Am 31. Dezember kamen die letzten 19000.
      const late = invoice(2, 50000, {
        ...paid('2027-12-31'),
        ...parts(['2026-11-30', 10000], ['2027-03-01', 20000]),
        discountCents: 1000,
      });
      // Erst im nächsten Jahr ganz bezahlt, eine Rate kam in diesem.
      const nextYear = invoice(3, 1000, { ...paid('2028-01-05'), ...parts(['2027-06-01', 300]) });
      const lastYear = invoice(4, 700, { ...paid('2026-12-30'), ...parts(['2026-12-01', 70]) });
      const discount = invoice(5, 4000, { ...paid('2027-02-01'), discountCents: 80 });
      const cancelled = invoice(6, 900, {
        ...parts(['2027-02-01', 90]),
        status: 'cancelled',
        paidAt: '2027-02-02',
      });
      const sharedOpen = invoice(7, 600, { ...both, ...parts(['2027-02-01', 60]) });
      const sharedPart = invoice(8, 500, {
        ...both,
        ...paid('2028-01-05'),
        ...parts(['2027-06-01', 50]),
      });
      const sharedLastYear = invoice(9, 400, {
        ...both,
        ...paid('2026-12-30'),
        ...parts(['2026-12-01', 40]),
      });
      await advisor.transaction(async (tx) => {
        await tx.upsertBusinessUnit(unitOf(hof));
        await tx.upsertBusinessUnit(unitOf(other));
      });
      await store.transaction(async (tx) => {
        for (const doc of [open, late, nextYear, lastYear, discount, cancelled, sharedOpen])
          await tx.insertDocument(doc);
        await tx.insertDocument(sharedPart);
        await tx.insertDocument(sharedLastYear);
      });
      const sums = (businessUnitId?: string) =>
        read(store, (tx) =>
          tx.sumInvoices({
            paidFrom: '2027-01-01',
            paidTo: '2027-12-31',
            ...(businessUnitId ? { businessUnitId } : {}),
          }),
        );
      const own = {
        openCents: 10000 - 100 - 2000,
        paidCents: 2000 + (20000 + 19000) + 300 + (4000 - 80),
      };
      expect(await sums()).toEqual({
        openCents: own.openCents + 540,
        paidCents: own.paidCents + 60 + 50,
        mixed: [],
      });
      // Gemischte Rechnungen kommen als Beleg, sobald etwas offen ist oder im Zeitraum Geld kam.
      expect(await sums(hof)).toEqual({ ...own, mixed: [sharedOpen, sharedPart] });
      expect(await sums(other)).toEqual({
        openCents: 0,
        paidCents: 0,
        mixed: [sharedOpen, sharedPart],
      });
    });

    it('nennt, was am Eingang und an Fahrten noch offen ist (FP-A8-03)', async () => {
      const { store, advisor } = openPair();
      const [hof, other] = [newId(), newId()];
      await advisor.transaction(async (tx) => {
        await tx.upsertBusinessUnit(unitOf(hof));
        await tx.upsertBusinessUnit(unitOf(other));
      });
      const work = (businessUnitId?: string | null) =>
        read(store, (tx) => tx.getInboundWork(businessUnitId));
      expect(await work()).toEqual({
        invoices: [],
        counts: { all: 0, withAccount: 0, handedOver: 0, handedOverNoAccount: 0 },
      });
      const accountId = newId();
      const full = {
        supplierName: 'Landhandel Beispiel',
        invoiceNumber: '4711',
        invoiceDate: '2027-01-02',
        grossCents: 4500,
        checkedAt: NOW,
      };
      const received = async (more: Partial<InboundInvoice>): Promise<InboundInvoice> => ({
        ...(await inboundOf(newId(), newId())),
        ...more,
      });
      const paid = { ...full, status: 'paid' as const, paidAt: '2027-01-10' };
      const handedOver = { at: NOW };
      const fresh = await received({});
      const toPay = await received({
        ...full,
        status: 'checked',
        accountId,
        businessUnitId: hof,
      });
      const noAccount = await received({ ...paid, businessUnitId: other });
      const done = await received({ ...paid, accountId, businessUnitId: hof });
      const given = await received({ ...paid, handedOver, accountId });
      const givenOpen = await received({ ...full, status: 'checked', handedOver });
      const rejected = await received({ status: 'rejected', rejectedAt: NOW, handedOver });
      // Eine Gutschrift an den Betrieb braucht kein Konto: Bezahlt wartet sie auf nichts,
      // und abgegeben zählt sie nicht als „ohne Konto" (TX1-KTO-001).
      const credit = await received({ ...paid, selfBilled: true, businessUnitId: hof });
      const creditGiven = await received({ ...paid, selfBilled: true, handedOver });
      const creditOpen = await received({ ...full, status: 'checked', selfBilled: true });
      await advisor.transaction((tx) =>
        tx.upsertAccount({
          id: accountId,
          name: 'Futter',
          origin: 'advisor',
          sortOrder: 1,
          createdAt: NOW,
        }),
      );
      await store.transaction(async (tx) => {
        for (const invoice of [
          ...[fresh, toPay, noAccount, done, given, givenOpen, rejected],
          ...[credit, creditGiven, creditOpen],
        ])
          await tx.insertInbound(invoice);
      });
      const all = await work();
      expect(new Set(all.invoices.map((invoice) => invoice.id))).toEqual(
        new Set([fresh, toPay, noAccount, givenOpen, creditOpen].map((invoice) => invoice.id)),
      );
      expect(all.invoices.find((invoice) => invoice.id === toPay.id)).toEqual(toPay);
      expect(all.counts).toEqual({
        all: 9,
        withAccount: 3,
        handedOver: 3,
        handedOverNoAccount: 1,
      });
      // Ein Betrieb: seine Belege und die ohne Betrieb.
      const ofHof = await work(hof);
      expect(new Set(ofHof.invoices.map((invoice) => invoice.id))).toEqual(
        new Set([fresh, toPay, givenOpen, creditOpen].map((invoice) => invoice.id)),
      );
      expect(ofHof.counts).toEqual({
        all: 8,
        withAccount: 3,
        handedOver: 3,
        handedOverNoAccount: 1,
      });

      // Der Stapel: dasselbe ohne das, was bei der betreuenden Stelle liegt.
      const pile = async (businessUnitId?: string) => {
        const { invoices, total } = await read(store, (tx) =>
          tx.listInboundPage({ state: 'pile', businessUnitId, offset: 0, limit: 10 }),
        );
        expect(total).toBe(invoices.length);
        return new Set(invoices.map((invoice) => invoice.id));
      };
      expect(await pile()).toEqual(
        new Set([fresh, toPay, noAccount, creditOpen].map((invoice) => invoice.id)),
      );
      expect(await pile(hof)).toEqual(
        new Set([fresh, toPay, creditOpen].map((invoice) => invoice.id)),
      );

      const refs = { unitId: hof, fromPlaceId: newId(), toPlaceId: newId() };
      const billed = tripOf(newId(), refs);
      const waiting = tripOf(newId(), refs);
      const statement = statementOf(newId(), 'FK-2027-0001', [billed]);
      await store.transaction(async (tx) => {
        await tx.upsertPlace(placeOf(refs.fromPlaceId, 'Hof'));
        await tx.upsertPlace(placeOf(refs.toPlaceId, 'Tierarzt'));
        await tx.upsertTrip(billed);
        await tx.upsertTrip(waiting);
        await tx.insertTravelStatement(statement);
        await tx.upsertTrip({ ...billed, statementId: statement.id });
      });
      expect(await read(store, (tx) => tx.listOpenTrips())).toEqual([waiting]);
    });

    it('liefert Fahrten und Abrechnungen seitenweise und gezielt (FP-A8-03, TX1-LST-001)', async () => {
      const { store, advisor } = openPair();
      const [hof, other] = [newId(), newId()];
      const places = { fromPlaceId: newId(), toPlaceId: newId() };
      await advisor.transaction(async (tx) => {
        await tx.upsertBusinessUnit(unitOf(hof));
        await tx.upsertBusinessUnit(unitOf(other));
      });
      const tripOn = (date: string, unitId: string, createdAt = NOW): Trip => ({
        ...tripOf(newId(), { unitId, ...places }),
        date,
        createdAt,
      });
      const early = tripOn('2026-12-31', hof);
      const second = tripOn('2027-01-12', other, '2027-01-12T10:00:00.000Z');
      const first = tripOn('2027-01-12', hof, '2027-01-12T09:00:00.000Z');
      const late = tripOn('2027-01-20', hof);
      const one: TravelStatement = {
        ...statementOf(newId(), 'FK-2026-0001', [early]),
        issueDate: '2026-12-31',
      };
      const two = statementOf(newId(), 'FK-2027-0001', [second]);
      const billed = [
        { ...early, statementId: one.id },
        { ...second, statementId: two.id },
      ];
      await store.transaction(async (tx) => {
        await tx.upsertPlace(placeOf(places.fromPlaceId, 'Hof'));
        await tx.upsertPlace(placeOf(places.toPlaceId, 'Tierarzt'));
        // Nicht nach Datum eingetragen.
        for (const trip of [second, late, early, first]) await tx.upsertTrip(trip);
        for (const statement of [one, two]) await tx.insertTravelStatement(statement);
        for (const trip of billed) await tx.upsertTrip(trip);
      });
      const trips = async (selection: Partial<TravelSelection> = {}) => {
        const slice = await read(store, (tx) =>
          tx.listTripPage({ offset: 0, limit: 10, ...selection }),
        );
        return [slice.trips.map((trip) => trip.id), slice.total];
      };
      // Neueste zuerst, am selben Tag die zuletzt eingetragene.
      expect(await trips()).toEqual([[late.id, second.id, first.id, early.id], 4]);
      expect(await trips({ offset: 1, limit: 2 })).toEqual([[second.id, first.id], 4]);
      expect(await trips({ limit: 0 })).toEqual([[], 4]);
      expect(await trips({ businessUnitId: hof })).toEqual([[late.id, first.id, early.id], 3]);
      const { trips: whole } = await read(store, (tx) => tx.listTripPage({ offset: 3, limit: 1 }));
      expect(whole).toEqual([billed[0]]);
      const within = async (from: string, to: string) =>
        (await read(store, (tx) => tx.findTrips({ by: 'period', from, to })))
          .map((trip) => trip.id)
          .sort();
      expect(await within('2027-01-12', '2027-01-20')).toEqual(
        [first.id, second.id, late.id].sort(),
      );
      expect(await within('2026-12-31', '2027-01-11')).toEqual([early.id]);

      // Am selben Tag gilt die Zeit der Anlage, bei gleicher Zeit die Kennung: weder die
      // Reihenfolge des Eintragens noch die der Kennungen, auch nicht umgekehrt.
      const ids = [newId(), newId(), newId(), newId()].sort();
      const sameDay = (id: string, hour: string): Trip => ({
        ...tripOn('2027-01-25', hof, `2027-01-25T${hour}:00:00.000Z`),
        id,
      });
      const nine = sameDay(ids[0]!, '09');
      const nineToo = sameDay(ids[2]!, '09');
      const ten = sameDay(ids[3]!, '10');
      const eleven = sameDay(ids[1]!, '11');
      await store.transaction(async (tx) => {
        for (const trip of [nineToo, ten, eleven, nine]) await tx.upsertTrip(trip);
      });
      expect(await trips({ limit: 4 })).toEqual([[eleven.id, ten.id, nine.id, nineToo.id], 8]);

      const statements = async (selection: Partial<TravelSelection> = {}) => {
        const slice = await read(store, (tx) =>
          tx.listTravelStatementPage({ offset: 0, limit: 10, ...selection }),
        );
        return [slice.statements.map((statement) => statement.number), slice.total];
      };
      expect(await statements()).toEqual([['FK-2027-0001', 'FK-2026-0001'], 2]);
      expect(await statements({ offset: 1, limit: 1 })).toEqual([['FK-2026-0001'], 2]);
      expect(await statements({ businessUnitId: other })).toEqual([['FK-2027-0001'], 1]);
      const found = (query: TravelStatementQuery) =>
        read(store, (tx) => tx.findTravelStatements(query));
      expect(await found({ by: 'ids', ids: [two.id, newId()] })).toEqual([two]);
      expect(await found({ by: 'ids', ids: [] })).toEqual([]);
      expect(await found({ by: 'issued', from: '2026-12-01', to: '2026-12-31' })).toEqual([one]);
      expect(await found({ by: 'issued', from: '2027-01-01', to: '2027-01-28' })).toEqual([]);
    });

    it('nennt den frühesten Tag, an dem Geld floss, auch je Betrieb (FP-A8-03, TX1-KTO-001)', async () => {
      const { store, advisor } = openPair();
      const [hof, other] = [newId(), newId()];
      await advisor.transaction(async (tx) => {
        await tx.upsertBusinessUnit(unitOf(hof));
        await tx.upsertBusinessUnit(unitOf(other));
      });
      const first = (businessUnitId?: string | null) =>
        read(store, (tx) => tx.getFirstPaymentDay(businessUnitId));
      expect(await first()).toBeNull();
      const line = (businessUnitId: string): Document['lines'][number] => ({
        id: newId(),
        catalogItemId: null,
        businessUnitId,
        name: 'Beispielleistung',
        quantity: 1,
        unit: 'C62',
        unitPriceCents: 1000,
        vat: { kind: 'taxable', ratePercent: 19 },
      });
      const received = async (more: Partial<InboundInvoice>): Promise<InboundInvoice> => ({
        ...(await inboundOf(newId(), newId())),
        supplierName: 'Landhandel Beispiel',
        invoiceNumber: '4711',
        invoiceDate: '2019-01-02',
        grossCents: 4500,
        checkedAt: NOW,
        status: 'paid',
        ...more,
      });
      const add = (work: (tx: StoreTx) => Promise<void>) => store.transaction(work);
      // Offenes, Aussortiertes und Gutschriften an den Betrieb zählen nicht.
      const open = { ...issuedOf(newId(), 'RE-2020-0001'), lines: [line(hof)] };
      const aside = await received({ status: 'rejected', rejectedAt: NOW, paidAt: '2018-01-01' });
      const selfBilled = await received({ selfBilled: true, paidAt: '2018-01-02' });
      await add(async (tx) => {
        await tx.insertDocument(open);
        for (const invoice of [aside, selfBilled]) await tx.insertInbound(invoice);
      });
      expect(await first()).toBeNull();
      await add(async (tx) => {
        await tx.insertDocument({
          ...issuedOf(newId(), 'RE-2024-0001'),
          status: 'paid',
          paidAt: '2024-05-01',
          lines: [line(hof)],
        });
        await tx.insertInbound(await received({ paidAt: '2024-06-01', businessUnitId: other }));
      });
      expect([await first(), await first(hof), await first(other)]).toEqual([
        '2024-05-01',
        '2024-05-01',
        '2024-06-01',
      ]);
      // Eine Rate an einer offenen Rechnung und an einem Beleg ohne Betrieb.
      await add((tx) =>
        tx.updateDocument({ ...open, partPayments: [{ date: '2023-03-01', cents: 100 }] }),
      );
      expect([await first(), await first(other)]).toEqual(['2023-03-01', '2024-06-01']);
      const parts = await received({
        paidAt: '2025-01-01',
        partPayments: [{ date: '2023-02-01', cents: 100 }],
      });
      await add((tx) => tx.insertInbound(parts));
      expect([await first(hof), await first(other)]).toEqual(['2023-02-01', '2023-02-01']);
      // Eine Fahrtkostenabrechnung am Tag ihrer Ausstellung.
      const trip = tripOf(newId(), { unitId: other, fromPlaceId: newId(), toPlaceId: newId() });
      await add(async (tx) => {
        await tx.upsertPlace(placeOf(trip.fromPlaceId, 'Hof'));
        await tx.upsertPlace(placeOf(trip.toPlaceId, 'Tierarzt'));
        await tx.upsertTrip(trip);
        await tx.insertTravelStatement({
          ...statementOf(newId(), 'FK-2022-0001', [trip]),
          issueDate: '2022-12-31',
        });
      });
      expect([await first(), await first(hof), await first(other)]).toEqual([
        '2022-12-31',
        '2023-02-01',
        '2022-12-31',
      ]);
    });

    it('zählt das Protokoll fortlaufend, ohne Lücke nach einem Abbruch', async () => {
      const store = open();
      expect(await read(store, (tx) => tx.lastAudit())).toBeNull();
      await store.transaction(async (tx) => {
        await tx.appendAudit(auditOf(1, null));
        await tx.appendAudit(auditOf(2, 'hash-1'));
      });
      await expect(
        store.transaction(async (tx) => {
          await tx.appendAudit(auditOf(99, 'hash-2'));
          throw new Error('Abbruch nach dem Protokolleintrag');
        }),
      ).rejects.toThrow();
      await store.transaction((tx) => tx.appendAudit(auditOf(3, 'hash-2')));

      const audit = await read(store, (tx) => tx.listAudit());
      expect(audit.map((entry) => [entry.seq, entry.hash])).toEqual([
        [1, 'hash-1'],
        [2, 'hash-2'],
        [3, 'hash-3'],
      ]);
      expect(await read(store, (tx) => tx.lastAudit())).toEqual({
        ...auditOf(3, 'hash-2'),
        seq: 3,
      });
    });

    it('schreibt viele Einträge des Protokolls auf einmal, fortlaufend und in ihrer Reihenfolge (FP-A5-03)', async () => {
      const store = open();
      await store.transaction((tx) => tx.appendAudit(auditOf(1, null)));
      const entries = Array.from({ length: 1200 }, (_, index) =>
        auditOf(index + 2, `hash-${index + 1}`),
      );
      await expect(
        store.transaction(async (tx) => {
          await tx.appendAudits(entries);
          throw new Error('Abbruch nach den Einträgen');
        }),
      ).rejects.toThrow();
      await store.transaction(async (tx) => {
        await tx.appendAudits(entries);
        await tx.appendAudits([]);
        await tx.appendAudit(auditOf(1202, 'hash-1201'));
      });
      const audit = await read(store, (tx) => tx.listAudit());
      expect(audit.map((entry) => entry.seq)).toEqual(audit.map((_, index) => index + 1));
      expect(audit).toHaveLength(1202);
      expect(audit[700]).toEqual({ ...auditOf(701, 'hash-700'), seq: 701 });
    });

    it('lässt Transaktionen nacheinander laufen', async () => {
      const store = open();
      // Jede liest, wartet und schreibt; liefen sie ineinander, sähen zwei denselben Stand.
      const bump = () =>
        store.transaction(async (tx) => {
          const before = await tx.lastNumber('count', YEAR);
          await new Promise((resolve) => setTimeout(resolve, 5));
          return [before, await tx.nextNumber('count', YEAR)];
        });
      expect(await Promise.all([bump(), bump(), bump()])).toEqual([
        [0, 1],
        [1, 2],
        [2, 3],
      ]);
    });
  });
}
