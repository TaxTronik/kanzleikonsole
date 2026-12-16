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
import type { InboundInvoice, InboundStoredFile } from '../inbound';
import type { AdvisorQuestion } from '../questions';
import type { AuditEntry, Store, StoreTx } from '../store';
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
