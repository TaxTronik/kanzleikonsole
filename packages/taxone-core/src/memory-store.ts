// =============================================================================
// Speicher im Arbeitsspeicher. Dient den Tests und als kleinste vollständige
// Vorlage für eigene Adapter (SQLite in der Standalone-App, Prisma im Portal).
// =============================================================================

import type { LogoFile } from './design';
import {
  inboundIsOpen,
  relatedInbound,
  type InboundInvoice,
  type InboundStoredFile,
} from './inbound';
import type { LedgerAccount } from './ledger';
import type { AdvisorQuestion } from './questions';
import type { BankTransaction } from './bank';
import type { AuditEntry, BankQuery, Block, InboundQuery, PaidMark, Store, StoreTx } from './store';
import { pairOf, type Place, type PlaceDistance, type TravelStatement, type Trip } from './travel';
import type { BusinessUnit, CatalogItem, Customer, Document, Settings, StoredFile } from './types';
import { asIssuedOn } from './checks';
import { paidWithin } from './payments';
import {
  bankSummary,
  customerPage,
  documentInUnit,
  documentMatches,
  documentOverview,
  documentPage,
  firstPaymentDay,
  inboundPage,
  inboundWork,
  invoiceSums,
  payableInbound,
  payableInvoice,
  travelStatementMatches,
  travelStatementPage,
  tripPage,
} from './pages';

const NOT_PAYABLE = 'Diesen offenen Beleg gibt es nicht.';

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

/** Ein Block aus dem ganzen Bestand (`Block` in ./store.ts). */
function blockOf<T, K extends string | number>(
  all: readonly T[],
  keyOf: (entry: T) => K,
  { after, limit }: Block<K>,
): T[] {
  return all
    .filter((entry) => after === null || keyOf(entry) > after)
    .sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1))
    .slice(0, limit);
}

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
  'accountIban',
  'bankRef',
] as const satisfies ReadonlyArray<keyof BankTransaction>;

/** Trifft die Frage auf einen Eingang zu? */
function inboundFilter(query: InboundQuery, s: State): (invoice: InboundInvoice) => boolean {
  switch (query.by) {
    case 'open':
      return inboundIsOpen;
    case 'payable':
      return (invoice) =>
        inboundIsOpen(invoice) || (invoice.status === 'paid' && paidWithin(invoice, query.periods));
    case 'reading':
      return ({ awaitsReading }) => !!awaitsReading;
    case 'ids': {
      const ids = new Set(query.ids);
      return ({ id }) => ids.has(id);
    }
    case 'files': {
      const hashes = new Set(query.sha256);
      return ({ files }) => files.some((file) => hashes.has(file.sha256));
    }
    case 'issued':
      return ({ invoiceDate }) =>
        !!invoiceDate && invoiceDate >= query.from && invoiceDate <= query.to;
    case 'mail':
      return ({ mail }) => mail?.messageId === query.messageId;
    case 'related': {
      const related = new Set(relatedInbound([...s.inbound.values()], query.to));
      return (invoice) => related.has(invoice);
    }
  }
}

/** Trifft die Frage auf eine Buchung zu? */
function bankFilter(query: BankQuery, s: State): (entry: BankTransaction) => boolean {
  const refOf = ({ resolution }: BankTransaction) =>
    resolution?.kind === 'invoice' || resolution?.kind === 'inbound' ? resolution : undefined;
  switch (query.by) {
    case 'open':
      return ({ resolution }) => !resolution;
    case 'ids': {
      const ids = new Set(query.ids);
      return ({ id }) => ids.has(id);
    }
    case 'advisor':
      return ({ resolution }) => resolution?.kind === 'advisor';
    case 'unpaid':
      return (entry) => {
        const ref = refOf(entry);
        const target = ref && (ref.kind === 'invoice' ? s.documents : s.inbound).get(ref.refId);
        return !!ref && target?.status !== 'paid';
      };
    case 'reversals':
      return ({ reversal }) => reversal === true;
    case 'period':
      return ({ bookingDate }) => bookingDate >= query.from && bookingDate <= query.to;
    case 'amounts': {
      const amounts = new Set(query.amounts);
      return ({ amountCents }) => amounts.has(amountCents);
    }
    case 'refs': {
      const refIds = new Set(query.refIds);
      return (entry) =>
        refIds.has(refOf(entry)?.refId ?? '') ||
        (entry.declined ?? []).some((refId) => refIds.has(refId));
    }
  }
}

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

  function insertBank(s: State, entries: readonly BankTransaction[]): void {
    const known = new Set([...s.bank.values()].map((entry) => entry.fingerprint));
    for (const entry of entries) {
      if (s.bank.has(entry.id) || known.has(entry.fingerprint)) {
        throw new Error('Diese Buchung ist schon bekannt.');
      }
      known.add(entry.fingerprint);
      s.bank.set(entry.id, copy(entry));
    }
  }

  function markPaid(s: State, { kind, id, paidAt, at }: PaidMark): void {
    if (kind === 'invoice') {
      const doc = s.documents.get(id);
      if (doc?.kind !== 'invoice' || doc.status !== 'open') throw new Error(NOT_PAYABLE);
      s.documents.set(id, { ...doc, status: 'paid', paidAt, updatedAt: at });
      return;
    }
    const invoice = s.inbound.get(id);
    if (!invoice || !inboundIsOpen(invoice)) throw new Error(NOT_PAYABLE);
    const checkedAt = invoice.checkedAt ?? at;
    s.inbound.set(id, { ...invoice, status: 'paid', checkedAt, paidAt, updatedAt: at });
  }

  function updateBank(s: State, entry: BankTransaction): void {
    const before = s.bank.get(entry.id);
    if (!before) throw new Error('Buchung nicht gefunden.');
    if (BANK_FACTS.some((key) => before[key] !== entry[key])) {
      throw new Error('Was die Bank gemeldet hat, ist unveränderlich.');
    }
    s.bank.set(entry.id, copy(entry));
  }

  const appendAudit = (s: State, entry: Omit<AuditEntry, 'seq'>) =>
    void s.audit.push({ ...entry, seq: s.audit.length + 1 });

  function tx(s: State): StoreTx {
    return {
      getSettings: async () => copy(s.settings),
      saveSettings: async (settings) => void (s.settings = copy(settings)),
      listBusinessUnits: async () => copy([...s.units.values()]),
      upsertBusinessUnit: async (unit) => void s.units.set(unit.id, copy(unit)),
      listCustomers: async () =>
        copy([...s.customers.values()]).sort((a, b) => a.name.localeCompare(b.name, 'de')),
      listCustomerPage: async (selection) =>
        copy(
          customerPage(
            [...s.customers.values()].sort((a, b) => a.name.localeCompare(b.name, 'de')),
            selection,
          ),
        ),
      getCustomer: async (id) => copy(s.customers.get(id) ?? null),
      findCustomers: async ({ ids }) =>
        copy([...s.customers.values()].filter((customer) => ids.includes(customer.id))),
      upsertCustomer: async (customer) => void s.customers.set(customer.id, copy(customer)),
      listCatalog: async () =>
        copy([...s.catalog.values()]).sort((a, b) => a.sortOrder - b.sortOrder),
      getCatalogItem: async (id) => copy(s.catalog.get(id) ?? null),
      upsertCatalogItem: async (item) => void s.catalog.set(item.id, copy(item)),
      listDocuments: async (filter) =>
        copy([...s.documents.values()]).filter((doc) => !filter?.kind || doc.kind === filter.kind),
      listDocumentBlock: async (block) =>
        copy(blockOf([...s.documents.values()], (doc) => doc.id, block)),
      listDocumentPage: async ({ businessUnitId, ...selection }) => {
        // Gewählt wird nach dem Datum der Liste (TX1-PFL-003), geliefert wie gespeichert.
        const listed = [...s.documents.values()]
          .filter((doc) => documentInUnit(doc, businessUnitId))
          .map((doc) => asIssuedOn(doc, selection.today));
        const { documents, ...numbers } = documentPage(
          listed,
          selection,
          (doc) => doc.customerSnapshot?.name ?? s.customers.get(doc.customerId ?? '')?.name ?? '',
        );
        return { ...numbers, documents: documents.map(({ id }) => copy(s.documents.get(id)!)) };
      },
      findDocuments: async (query) =>
        copy([...s.documents.values()].filter(documentMatches(query, [...s.documents.values()]))),
      listPayableInvoices: async (periods) => {
        const all = [...s.documents.values()];
        return copy(
          all.filter(documentMatches({ by: 'payable', periods }, all)).map(payableInvoice),
        );
      },
      getDocumentOverview: async (selection) =>
        copy(documentOverview([...s.documents.values()], selection)),
      sumInvoices: async (selection) => copy(invoiceSums([...s.documents.values()], selection)),
      getFirstPaymentDay: async (businessUnitId) =>
        firstPaymentDay(
          {
            documents: [...s.documents.values()],
            inbound: [...s.inbound.values()],
            statements: [...s.statements.values()],
          },
          businessUnitId,
        ),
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
      markPaid: async (marks) => {
        for (const mark of marks) markPaid(s, mark);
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
      listLastNumbers: async () => Object.fromEntries(s.numbers),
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
          .filter((file) => !filter?.documentIds || filter.documentIds.includes(file.documentId))
          .map(({ documentId, kind, sha256 }) => ({ documentId, kind, sha256 })),
      listPlaces: async () => copy([...s.places.values()]),
      upsertPlace: async (place) => void s.places.set(place.id, copy(place)),
      listDistances: async () => copy([...s.distances.values()]),
      upsertDistance: async (distance) =>
        void s.distances.set(pairOf(...distance.placeIds).join(':'), copy(distance)),
      listTrips: async () => copy([...s.trips.values()]),
      listOpenTrips: async () => copy([...s.trips.values()].filter((trip) => !trip.statementId)),
      listTripPage: async (selection) => copy(tripPage([...s.trips.values()], selection)),
      findTrips: async ({ from, to }) =>
        copy([...s.trips.values()].filter(({ date }) => date >= from && date <= to)),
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
      listTravelStatementBlock: async (block) =>
        copy(blockOf([...s.statements.values()], (statement) => statement.id, block)),
      listTravelStatementPage: async (selection) =>
        copy(travelStatementPage([...s.statements.values()], selection)),
      findTravelStatements: async (query) =>
        copy([...s.statements.values()].filter(travelStatementMatches(query))),
      getTravelStatement: async (id) => copy(s.statements.get(id) ?? null),
      insertTravelStatement: async (statement) => {
        if (s.statements.has(statement.id)) throw new Error('Abrechnung existiert bereits.');
        s.statements.set(statement.id, copy(statement));
      },
      getInboundWork: async (businessUnitId) =>
        copy(inboundWork([...s.inbound.values()], businessUnitId)),
      listInbound: async () => copy([...s.inbound.values()]),
      listInboundPage: async (selection) => copy(inboundPage([...s.inbound.values()], selection)),
      findInbound: async (query) => copy([...s.inbound.values()].filter(inboundFilter(query, s))),
      listPayableInbound: async (periods) =>
        copy(
          [...s.inbound.values()]
            .filter(inboundFilter({ by: 'payable', periods }, s))
            .map(payableInbound),
        ),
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
      findBankTransactions: async (query) =>
        copy([...s.bank.values()].filter(bankFilter(query, s))),
      getBankSummary: async (limit) => copy(bankSummary([...s.bank.values()], limit)),
      getBankTransaction: async (id) => copy(s.bank.get(id) ?? null),
      insertBankTransaction: async (entry) => insertBank(s, [entry]),
      insertBankTransactions: async (entries) => insertBank(s, entries),
      updateBankTransaction: async (entry) => updateBank(s, entry),
      updateBankTransactions: async (entries) => {
        for (const entry of entries) updateBank(s, entry);
      },
      getLogo: async () => copy(s.logo),
      saveLogo: async (logo) => void (s.logo = copy(logo)),
      appendAudit: async (entry) => appendAudit(s, entry),
      appendAudits: async (entries) => {
        for (const entry of entries) appendAudit(s, entry);
      },
      lastAudit: async () => copy(s.audit.at(-1) ?? null),
      listAudit: async () => copy(s.audit),
      listAuditBlock: async (block) => copy(blockOf(s.audit, (entry) => entry.seq, block)),
      findAudit: async (documentIds) =>
        copy(s.audit.filter(({ documentId }) => documentId && documentIds.includes(documentId))),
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
