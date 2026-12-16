// =============================================================================
// Speicher im Arbeitsspeicher. Dient den Tests und als kleinste vollständige
// Vorlage für eigene Adapter (SQLite in der Standalone-App, Prisma im Portal).
// =============================================================================

import type { LogoFile } from './design';
import type { InboundInvoice, InboundStoredFile } from './inbound';
import type { LedgerAccount } from './ledger';
import type { AdvisorQuestion } from './questions';
import type { BankTransaction } from './bank';
import type { AuditEntry, Store, StoreTx } from './store';
import { pairOf, type Place, type PlaceDistance, type TravelStatement, type Trip } from './travel';
import type { BusinessUnit, CatalogItem, Customer, Document, Settings, StoredFile } from './types';

interface State {
  settings: Settings | null;
  units: Map<string, BusinessUnit>;
  customers: Map<string, Customer>;
  catalog: Map<string, CatalogItem>;
  documents: Map<string, Document>;
  numbers: Map<string, number>;
  files: Map<string, StoredFile>;
  places: Map<string, Place>;
  distances: Map<string, PlaceDistance>;
  trips: Map<string, Trip>;
  statements: Map<string, TravelStatement>;
  inbound: Map<string, InboundInvoice>;
  inboundFiles: Map<string, InboundStoredFile>;
  accounts: Map<string, LedgerAccount>;
  questions: Map<string, AdvisorQuestion>;
  bank: Map<string, BankTransaction>;
  logo: LogoFile | null;
  audit: AuditEntry[];
}

const copy = <T>(value: T): T => structuredClone(value);

/** Was die Bank zu einer Buchung gemeldet hat; es ändert sich nie (Trigger in SQLite). */
const BANK_FACTS = [
  'fingerprint',
  'bookingDate',
  'valueDate',
  'amountCents',
  'counterparty',
  'counterpartyIban',
  'purpose',
  'reversal',
] as const satisfies ReadonlyArray<keyof BankTransaction>;

export function createMemoryStore(): Store {
  let state: State = {
    settings: null,
    units: new Map(),
    customers: new Map(),
    catalog: new Map(),
    documents: new Map(),
    numbers: new Map(),
    files: new Map(),
    places: new Map(),
    distances: new Map(),
    trips: new Map(),
    statements: new Map(),
    inbound: new Map(),
    inboundFiles: new Map(),
    accounts: new Map(),
    questions: new Map(),
    bank: new Map(),
    logo: null,
    audit: [],
  };
  // Transaktionen laufen nacheinander (Zusage in ./store.ts): Jede beginnt erst,
  // wenn die vorige festgeschrieben oder verworfen ist, und sieht deren Stand.
  let queue: Promise<unknown> = Promise.resolve();

  function tx(s: State): StoreTx {
    return {
      getSettings: async () => copy(s.settings),
      saveSettings: async (settings) => void (s.settings = copy(settings)),
      listBusinessUnits: async () => copy([...s.units.values()]),
      upsertBusinessUnit: async (unit) => void s.units.set(unit.id, copy(unit)),
      listCustomers: async () =>
        copy([...s.customers.values()]).sort((a, b) => a.name.localeCompare(b.name, 'de')),
      getCustomer: async (id) => copy(s.customers.get(id) ?? null),
      upsertCustomer: async (customer) => void s.customers.set(customer.id, copy(customer)),
      listCatalog: async () =>
        copy([...s.catalog.values()]).sort((a, b) => a.sortOrder - b.sortOrder),
      getCatalogItem: async (id) => copy(s.catalog.get(id) ?? null),
      upsertCatalogItem: async (item) => void s.catalog.set(item.id, copy(item)),
      listDocuments: async (filter) =>
        copy([...s.documents.values()]).filter((doc) => !filter?.kind || doc.kind === filter.kind),
      getDocument: async (id) => copy(s.documents.get(id) ?? null),
      insertDocument: async (doc) => {
        if (s.documents.has(doc.id)) throw new Error('Beleg existiert bereits.');
        s.documents.set(doc.id, copy(doc));
      },
      updateDocument: async (doc) => {
        const before = s.documents.get(doc.id);
        if (!before) throw new Error('Beleg nicht gefunden.');
        if (before.number && before.number !== doc.number) {
          throw new Error('Eine vergebene Belegnummer ist unveränderlich.');
        }
        // Wie der Trigger in SQLite: Art und Prüfsumme eines ausgestellten Belegs
        // bleiben. Einen geänderten Inhalt erkennt dann die Gesamtprüfung am Hash.
        if (before.number && (before.kind !== doc.kind || before.contentHash !== doc.contentHash)) {
          throw new Error('Art und Prüfsumme eines ausgestellten Belegs sind unveränderlich.');
        }
        s.documents.set(doc.id, copy(doc));
      },
      deleteDraft: async (id) => {
        const doc = s.documents.get(id);
        if (doc && (doc.status !== 'draft' || doc.number)) {
          throw new Error('Ausgestellte Belege werden nicht gelöscht.');
        }
        s.documents.delete(id);
      },
      nextNumber: async (series, year) => {
        const key = `${series}:${year}`;
        const next = (s.numbers.get(key) ?? 0) + 1;
        s.numbers.set(key, next);
        return next;
      },
      lastNumber: async (series, year) => s.numbers.get(`${series}:${year}`) ?? 0,
      putFile: async (file) => {
        const key = `${file.documentId}:${file.kind}`;
        if (s.files.has(key)) throw new Error('Belegdateien werden nicht überschrieben.');
        // Wie der Fremdschlüssel einer Datenbank: erst der Beleg, dann seine Dateien.
        if (!s.documents.get(file.documentId)?.number && !s.statements.has(file.documentId)) {
          throw new Error('Dateien gehören zu einem gespeicherten, ausgestellten Beleg.');
        }
        s.files.set(key, copy(file));
      },
      listFileHashes: async (filter) =>
        [...s.files.values()]
          .filter((file) => !filter?.documentId || file.documentId === filter.documentId)
          .map(({ documentId, kind, sha256 }) => ({ documentId, kind, sha256 })),
      listPlaces: async () => copy([...s.places.values()]),
      upsertPlace: async (place) => void s.places.set(place.id, copy(place)),
      listDistances: async () => copy([...s.distances.values()]),
      upsertDistance: async (distance) =>
        void s.distances.set(pairOf(...distance.placeIds).join(':'), copy(distance)),
      listTrips: async () => copy([...s.trips.values()]),
      getTrip: async (id) => copy(s.trips.get(id) ?? null),
      upsertTrip: async (trip) => {
        if (s.trips.get(trip.id)?.statementId) {
          throw new Error('Abgerechnete Fahrten sind unveränderlich.');
        }
        s.trips.set(trip.id, copy(trip));
      },
      deleteTrip: async (id) => {
        if (s.trips.get(id)?.statementId) {
          throw new Error('Abgerechnete Fahrten werden nicht gelöscht.');
        }
        s.trips.delete(id);
      },
      listTravelStatements: async () => copy([...s.statements.values()]),
      getTravelStatement: async (id) => copy(s.statements.get(id) ?? null),
      insertTravelStatement: async (statement) => {
        if (s.statements.has(statement.id)) throw new Error('Abrechnung existiert bereits.');
        s.statements.set(statement.id, copy(statement));
      },
      listInbound: async () => copy([...s.inbound.values()]),
      getInbound: async (id) => copy(s.inbound.get(id) ?? null),
      insertInbound: async (invoice) => {
        if (s.inbound.has(invoice.id)) throw new Error('Eingang existiert bereits.');
        s.inbound.set(invoice.id, copy(invoice));
      },
      updateInbound: async (invoice) => {
        const before = s.inbound.get(invoice.id);
        if (!before) throw new Error('Eingang nicht gefunden.');
        if (JSON.stringify(before.files) !== JSON.stringify(invoice.files)) {
          throw new Error('Die Dateien eines Eingangs sind unveränderlich.');
        }
        s.inbound.set(invoice.id, copy(invoice));
      },
      deleteInbound: async (id) => {
        const invoice = s.inbound.get(id);
        if (invoice && invoice.status !== 'rejected') {
          throw new Error('Gelöscht wird nur, was aussortiert ist.');
        }
        s.inbound.delete(id);
        for (const key of [...s.inboundFiles.keys()]) {
          if (key.startsWith(`${id}:`)) s.inboundFiles.delete(key);
        }
      },
      putInboundFile: async (file) => {
        const key = `${file.inboundId}:${file.fileId}`;
        if (s.inboundFiles.has(key)) {
          throw new Error('Dateien eines Eingangs werden nicht überschrieben.');
        }
        if (!s.inbound.get(file.inboundId)?.files.some((entry) => entry.id === file.fileId)) {
          throw new Error('Die Datei gehört zu keinem gespeicherten Eingang.');
        }
        s.inboundFiles.set(key, copy(file));
      },
      listAccounts: async () =>
        copy([...s.accounts.values()]).sort((a, b) => a.sortOrder - b.sortOrder),
      upsertAccount: async (account) => void s.accounts.set(account.id, copy(account)),
      listQuestions: async () => copy([...s.questions.values()]),
      upsertQuestion: async (question) => void s.questions.set(question.id, copy(question)),
      deleteQuestion: async (id) => {
        if (s.questions.get(id)?.answer) throw new Error('Eine beantwortete Frage bleibt stehen.');
        s.questions.delete(id);
      },
      listBankTransactions: async () => copy([...s.bank.values()]),
      getBankTransaction: async (id) => copy(s.bank.get(id) ?? null),
      insertBankTransaction: async (entry) => {
        if ([...s.bank.values()].some((known) => known.fingerprint === entry.fingerprint)) {
          throw new Error('Diese Buchung ist schon bekannt.');
        }
        s.bank.set(entry.id, copy(entry));
      },
      updateBankTransaction: async (entry) => {
        const before = s.bank.get(entry.id);
        if (!before) throw new Error('Buchung nicht gefunden.');
        if (BANK_FACTS.some((key) => before[key] !== entry[key])) {
          throw new Error('Was die Bank gemeldet hat, ist unveränderlich.');
        }
        s.bank.set(entry.id, copy(entry));
      },
      getLogo: async () => copy(s.logo),
      saveLogo: async (logo) => void (s.logo = copy(logo)),
      appendAudit: async (entry) => void s.audit.push({ ...entry, seq: s.audit.length + 1 }),
      lastAudit: async () => copy(s.audit.at(-1) ?? null),
      listAudit: async () => copy(s.audit),
    };
  }

  return {
    transaction<T>(work: (t: StoreTx) => Promise<T>): Promise<T> {
      const run = queue.then(async () => {
        const draft = copy(state);
        const result = await work(tx(draft));
        state = draft;
        return result;
      });
      queue = run.catch(() => undefined);
      return run;
    },
    // Hinter laufenden Transaktionen einreihen, damit nur festgeschriebene
    // Dateien sichtbar sind.
    readFile: (documentId, kind) =>
      queue.then(() => copy(state.files.get(`${documentId}:${kind}`) ?? null)),
    readInboundFile: (inboundId, fileId) =>
      queue.then(() => copy(state.inboundFiles.get(`${inboundId}:${fileId}`) ?? null)),
  };
}
