// =============================================================================
// „Ist alles in Ordnung?" – die Gesamtprüfung des Bestands.
//
// Regelbasiert und wiederholbar: gleiche Daten, gleiches Ergebnis. Ein
// Sprachmodell kann dieses Ergebnis später erklären und Rückfragen dazu
// beantworten; es ersetzt die Prüfung nicht.
//
// Jede bestandene Prüfung liefert eine Meldung mit `ok`, damit die Oberfläche
// zeigen kann, was geprüft wurde, und nicht nur, was fehlt.
// =============================================================================

import { DEFAULT_PRODUCT_NAME } from './brand';
import { unclaimedPayments } from './checks';
import { addDays, yearOf, type IsoDate } from './dates';
import { isValidIban } from './iban';
import {
  inboundDebitDue,
  inboundEuroCents,
  inboundForeign,
  inboundOverdue,
  inboundSignedCents,
  inboundWaiting,
  type InboundInvoice,
} from './inbound';
import { brokenAuditLink, documentHash, travelStatementHash, type FileHash } from './integrity';
import { fmtEUR } from './money';
import type { LedgerAccount } from './ledger';
import { invoiceDueCents } from './payments';
import type { AuditEntry } from './store';
import type { TravelStatement, Trip } from './travel';
import type { CatalogItem, Document, Finding, Seller, Settings } from './types';

export interface HealthInput {
  /** Wie das Programm heißt; ohne Angabe der Standardname (./brand.ts). */
  productName?: string;
  settings: Settings;
  documents: readonly Document[];
  catalog: readonly CatalogItem[];
  audit: readonly AuditEntry[];
  fileHashes: readonly FileHash[];
  trips: readonly Trip[];
  travelStatements: readonly TravelStatement[];
  inbound: readonly InboundInvoice[];
  /** Buchungen vom Kontoauszug, zu denen taxone eine Frage hat. */
  bankQuestions?: number;
  /**
   * @deprecated Wird nicht mehr gelesen: Bezahlte Belege ohne Konto meldet die
   * Prüfung unter TX1-PRF-014 (TX1-PRF-016 ist entfallen).
   */
  accounts?: readonly LedgerAccount[];
  /**
   * Zuletzt vergebene Nummer je „Nummernkreis:Jahr" (`offer`, `invoice`,
   * `travel`). Fehlt ein Schlüssel, prüft die Folge nur bis zur höchsten
   * vorhandenen Nummer.
   */
  lastNumbers: Readonly<Record<string, number>>;
  today: IsoDate;
  checkedAt: string;
}

/** Womit die Prüfung ausgestellte Belege vergleicht: ihre Dateien und ihre Protokolleinträge. */
export interface HealthProof {
  fileHashes: readonly FileHash[];
  audit: readonly AuditEntry[];
}

type Blocks<T> = Iterable<T> | AsyncIterable<T>;

/**
 * Derselbe Bestand in Blöcken: Die Prüfung hält davon nie mehr als einen
 * (TX1-LST-001). Jeder Block bringt mit, was zu seinen Belegen gehört.
 */
export interface HealthSource extends Omit<
  HealthInput,
  'documents' | 'audit' | 'fileHashes' | 'trips' | 'travelStatements' | 'accounts'
> {
  documents: Blocks<HealthProof & { documents: readonly Document[] }>;
  travelStatements: Blocks<HealthProof & { statements: readonly TravelStatement[] }>;
  /** Das ganze Protokoll nach `seq`. */
  audit: Blocks<readonly AuditEntry[]>;
  /** Fahrten, die noch in keiner Abrechnung stehen. */
  openTrips: readonly Trip[];
  /** Geld zu stornierten Rechnungen ohne Entscheidung (`unclaimedPayments` in ./checks.ts). */
  unclaimed: readonly Document[];
  /**
   * `lastNumbers` nach dem letzten Block. Wer zwischen den Blöcken etwas ausstellt,
   * hinterlässt sonst scheinbar eine Lücke. Fehlt es, steht der Bestand still.
   */
  numbersNow?: () => Promise<Readonly<Record<string, number>>>;
}

export interface HealthReport {
  status: 'ok' | 'attention' | 'problem';
  /** Ein Satz, der das Ergebnis zusammenfasst. */
  headline: string;
  /**
   * Der Satz darunter: was jetzt von ihr gebraucht wird. Auch wenn alles in
   * Ordnung ist, nennt er, was noch auf ihre Antwort wartet.
   */
  lead: string;
  /**
   * Regelkennungen der Hinweise, die auf die Nutzerin warten (Belege, Buchungen,
   * Fahrten). Sie gehören zu dem, was zu tun ist, nicht zu den bloßen Hinweisen.
   */
  waitingRuleIds: string[];
  findings: Finding[];
  checkedAt: string;
}

/** Hinweise, die auf eine Antwort oder einen Tipp der Nutzerin warten, nicht auf die Betreuung. */
const WAITING_RULES: readonly string[] = [
  'TX1-PRF-013-FAHRTEN-OFFEN',
  'TX1-PRF-014-EINGANG',
  'TX1-PRF-017-KONTOAUSZUG',
  'TX1-PRF-019-LASTSCHRIFT',
];

function plural(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count} ${many}`;
}

function sellerChecks(settings: Settings): Finding[] {
  const { seller } = settings;
  const findings: Finding[] = [];
  const addressComplete = seller.name && seller.street && seller.postalCode && seller.city;
  const taxId = seller.taxNumber || seller.vatId;
  if (addressComplete && !taxId && settings.lockTaxIds) {
    // Gesperrt kann sie die Kennung nicht selbst eintragen: Die Meldung führt
    // nicht in die Einstellungen, sondern sagt, wer sie einträgt (wie checks.ts).
    findings.push({
      ruleId: 'TX1-PRF-001-STAMMDATEN',
      level: 'error',
      message: 'Ihre Steuernummer fehlt noch.',
      hint: `Die Steuernummer trägt ${settings.advisorLabel} ein. Bis dahin lassen sich Rechnungen nur als Entwurf speichern.`,
    });
  } else if (!addressComplete || !taxId) {
    findings.push({
      ruleId: 'TX1-PRF-001-STAMMDATEN',
      level: 'error',
      message: !addressComplete
        ? 'Ihr Name oder Ihre Anschrift fehlt noch.'
        : 'Ihre Steuernummer fehlt noch.',
      hint: 'Ohne diese Angaben kann keine Rechnung ausgestellt werden.',
      target: 'settings',
    });
  } else {
    findings.push({
      ruleId: 'TX1-PRF-001-STAMMDATEN',
      level: 'ok',
      message: 'Ihre eigenen Angaben für Rechnungen sind vollständig.',
    });
  }
  if (!seller.iban?.trim()) {
    findings.push({
      ruleId: 'TX1-PRF-002-BANK',
      level: 'warning',
      message: 'Es ist keine Bankverbindung hinterlegt.',
      hint: 'Ohne IBAN auf der Rechnung wissen Kunden nicht, wohin sie überweisen sollen.',
      target: 'settings',
    });
  } else if (!isValidIban(seller.iban)) {
    // Neue Eingaben lehnt das Speichern schon ab; das gilt älteren Beständen und
    // der Vorbelegung durch eine Host-Anwendung. Eine Warnung, keine Sperre.
    findings.push({
      ruleId: 'TX1-PRF-002-BANK',
      level: 'warning',
      message: 'Ihre IBAN stimmt nicht.',
      hint: 'Bitte in den Einstellungen noch einmal vom Kontoauszug abschreiben. Bis dahin steht sie falsch auf jeder Rechnung.',
      target: 'settings',
    });
  }
  // BR-CO-26 der EN 16931: Ohne USt-IdNr. braucht die E-Rechnung eine Kennung des
  // Verkäufers (BT-29), sonst kann der Empfänger sie ablehnen. Die Kennung pflegt
  // nur die betreuende Stelle: kein Weg in die Einstellungen, keine Sperre.
  const { sellerId } = seller as Seller & { sellerId?: string };
  if (seller.taxNumber?.trim() && !seller.vatId?.trim() && !sellerId?.trim()) {
    findings.push({
      ruleId: 'TX1-PRF-020-KENNUNG',
      level: 'warning',
      message: 'Ihren E-Rechnungen fehlt eine Kennung als Verkäufer.',
      hint: `Ohne USt-IdNr. braucht die E-Rechnung eine Verkäuferkennung, sonst kann der Empfänger sie ablehnen. Die Kennung trägt ${settings.advisorLabel} ein.`,
    });
  }
  return findings;
}

/** Nummernkreis der Fahrtkostenabrechnungen im Speicher (`nextNumber('travel', Jahr)`). */
const TRAVEL_SERIES = 'travel';

/** Nummern je „Nummernkreis:Jahr", wie sie in den Belegen stehen. */
type Numbers = Map<string, number[]>;

function addNumber(numbers: Numbers, series: string, issueDate: IsoDate, number: string): void {
  const key = `${series}:${yearOf(issueDate)}`;
  const known = numbers.get(key) ?? [];
  known.push(Number(/(\d+)$/.exec(number)?.[1]));
  numbers.set(key, known);
}

/**
 * Vollständig ist eine Folge, wenn alles da ist, was beim ersten Block vergeben
 * war, nichts doppelt ist und nichts über das hinausgeht, was jetzt vergeben ist.
 */
function numberChecks(
  bySeries: Numbers,
  before: Readonly<Record<string, number>>,
  now: Readonly<Record<string, number>> | undefined,
  settings: Settings,
): Finding[] {
  const problems: string[] = [];
  for (const [key, numbers] of bySeries) {
    // Ohne zuletzt vergebene Nummer prüft die Folge bis zur höchsten vorhandenen;
    // dann fiele nur eine fehlende letzte Nummer nicht auf.
    const first = before[key] ?? (now ? 0 : numbers.reduce((a, b) => Math.max(a, b), 0));
    const last = now ? (now[key] ?? 0) : first;
    const complete =
      new Set(numbers).size === numbers.length &&
      numbers.filter((no) => no <= first).length === first &&
      numbers.every((no) => Number.isInteger(no) && no >= 1 && no <= last);
    if (!complete) problems.push(key);
  }
  if (problems.length > 0) {
    const travel = problems.some((key) => key.startsWith(`${TRAVEL_SERIES}:`));
    const documents = problems.some((key) => !key.startsWith(`${TRAVEL_SERIES}:`));
    const what =
      travel && documents
        ? 'der Belege und der Fahrtkostenabrechnungen'
        : travel
          ? 'der Fahrtkostenabrechnungen'
          : 'der Belege';
    return [
      {
        ruleId: 'TX1-PRF-003-NUMMERN',
        level: 'error',
        message: `In der Nummernfolge ${what} fehlt etwas oder eine Nummer ist doppelt.`,
        hint: `Bitte ${settings.advisorLabel} informieren.`,
        target: documents ? 'documents' : 'travel',
      },
    ];
  }
  return bySeries.size > 0
    ? [
        {
          ruleId: 'TX1-PRF-003-NUMMERN',
          level: 'ok',
          message: 'Die Belegnummern sind fortlaufend und ohne Lücke.',
        },
      ]
    : [];
}

/** Was das Protokoll beim Ausstellen über einen Beleg oder eine Abrechnung festgehalten hat. */
interface IssueRecord {
  contentHash?: string;
  /** Hash der PDF einer Fahrtkostenabrechnung; fehlt bei älteren Einträgen. */
  pdfSha256?: string;
}

/**
 * Die Einträge `issue:…` und `travel:issue` je Kennung. Das Protokoll ist
 * verkettet und unveränderlich: Wer Beleg und Prüfsumme gemeinsam ändert,
 * fällt am Vergleich mit diesem Eintrag auf.
 */
function issueRecords(audit: readonly AuditEntry[]): Map<string, IssueRecord> {
  const records = new Map<string, IssueRecord>();
  for (const entry of audit) {
    if (!entry.documentId || records.has(entry.documentId)) continue;
    if (!entry.action.startsWith('issue:') && entry.action !== 'travel:issue') continue;
    let detail: unknown;
    try {
      detail = JSON.parse(entry.detail);
    } catch {
      continue; // Nichts abzugleichen; die Kette selbst prüft TX1-PRF-018.
    }
    if (!detail || typeof detail !== 'object') continue;
    const { contentHash, pdfSha256 } = detail as Record<string, unknown>;
    records.set(entry.documentId, {
      ...(typeof contentHash === 'string' ? { contentHash } : {}),
      ...(typeof pdfSha256 === 'string' ? { pdfSha256 } : {}),
    });
  }
  return records;
}

/** Das Protokoll gehört zum ganzen Bestand, nicht nur zu den Rechnungen. */
async function auditChecks({ audit, settings }: HealthSource): Promise<Finding[]> {
  let last: string | null = null;
  let entries = 0;
  for await (const block of audit) {
    if ((await brokenAuditLink(block, last)) !== null) {
      return [
        {
          ruleId: 'TX1-PRF-018-PROTOKOLL',
          level: 'error',
          message: 'Das Änderungsprotokoll ist nicht mehr lückenlos.',
          hint: `Bitte ${settings.advisorLabel} informieren.`,
        },
      ];
    }
    entries += block.length;
    last = block.at(-1)?.hash ?? last;
  }
  return entries > 0
    ? [
        {
          ruleId: 'TX1-PRF-018-PROTOKOLL',
          level: 'ok',
          message: 'Das Änderungsprotokoll ist lückenlos.',
        },
      ]
    : [];
}

/** Die abgelegten Dateien je Beleg, einmal gruppiert statt je Beleg alle zu durchsuchen. */
function filesByDocument(fileHashes: readonly FileHash[]): Map<string, FileHash[]> {
  const byDoc = new Map<string, FileHash[]>();
  for (const file of fileHashes) {
    const list = byDoc.get(file.documentId);
    if (list) list.push(file);
    else byDoc.set(file.documentId, [file]);
  }
  return byDoc;
}

/** So viele Belege rechnet die Prüfung gleichzeitig nach (wie das Protokoll, ./integrity.ts). */
export const HASH_BLOCK = 256;

/** Was die Prüfung sich von den Belegen merkt, während die Blöcke vorbeiziehen. */
interface DocumentTally {
  /** Nummern nachträglich veränderter Belege. */
  changed: string[];
  issued: number;
  /** Ausgestellte Rechnungen und Stornobelege; davon ohne maschinenlesbare Datei. */
  invoices: { all: number; withoutXml: number };
  /** Es gibt eine ausgestellte Rechnung (kein Storno). */
  billed: boolean;
  overdue: { count: number; cents: number };
  oldDrafts: number;
}

async function tallyDocuments(source: HealthSource, numbers: Numbers): Promise<DocumentTally> {
  const tally: DocumentTally = {
    changed: [],
    issued: 0,
    invoices: { all: 0, withoutXml: 0 },
    billed: false,
    overdue: { count: 0, cents: 0 },
    oldDrafts: 0,
  };
  const draftLimit = addDays(source.today, -7);
  for await (const { documents, fileHashes, audit } of source.documents) {
    for (const doc of documents) {
      if (doc.number)
        addNumber(numbers, doc.kind === 'offer' ? 'offer' : 'invoice', doc.issueDate, doc.number);
      if (doc.kind === 'invoice' && doc.number) tally.billed = true;
      if (doc.status === 'draft' && doc.updatedAt.slice(0, 10) < draftLimit) tally.oldDrafts += 1;
      if (
        doc.kind === 'invoice' &&
        doc.status === 'open' &&
        !!doc.dueDate &&
        doc.dueDate < source.today
      ) {
        tally.overdue.count += 1;
        // Offen ist der Betrag ohne die Teilzahlungen (TX1-BNK-001).
        tally.overdue.cents += invoiceDueCents(doc);
      }
    }
    await compareIssued(documents, { fileHashes, audit }, tally);
  }
  // Ein Block kommt nach Kennung; genannt werden die Nummern der Reihe nach.
  tally.changed.sort();
  return tally;
}

/** Rechnet die ausgestellten Belege nach und vergleicht sie mit Prüfsumme, Protokoll und Dateien. */
async function compareIssued(
  documents: readonly Document[],
  proof: HealthProof,
  tally: DocumentTally,
): Promise<void> {
  const issued = documents.filter((doc) => doc.number);
  const records = issueRecords(proof.audit);
  const byDoc = filesByDocument(proof.fileHashes);
  for (let start = 0; start < issued.length; start += HASH_BLOCK) {
    const block = issued.slice(start, start + HASH_BLOCK);
    const hashes = await Promise.all(
      block.map((doc) => documentHash(doc, byDoc.get(doc.id) ?? [])),
    );
    for (const [index, doc] of block.entries()) {
      const logged = records.get(doc.id)?.contentHash;
      if (
        hashes[index] !== doc.contentHash ||
        (logged !== undefined && logged !== doc.contentHash)
      ) {
        tally.changed.push(doc.number!);
      }
      if (doc.kind === 'offer') continue;
      tally.invoices.all += 1;
      if (!(byDoc.get(doc.id) ?? []).some((file) => file.kind === 'xml'))
        tally.invoices.withoutXml += 1;
    }
  }
  tally.issued += issued.length;
}

function integrityChecks(
  { changed, issued, invoices }: DocumentTally,
  settings: Settings,
): Finding[] {
  if (issued === 0) return [];
  const findings: Finding[] = [];
  if (changed.length > 0) {
    findings.push({
      ruleId: 'TX1-PRF-004-UNVERAENDERT',
      level: 'error',
      message: `Ausgestellte Belege wurden nachträglich verändert: ${changed.slice(0, 5).join(', ')}.`,
      hint: `Bitte ${settings.advisorLabel} informieren.`,
      target: 'documents',
    });
  } else {
    findings.push({
      ruleId: 'TX1-PRF-004-UNVERAENDERT',
      level: 'ok',
      message: 'Alle ausgestellten Belege sind unverändert gespeichert.',
    });
  }
  if (invoices.withoutXml > 0) {
    findings.push({
      ruleId: 'TX1-PRF-005-XML',
      level: 'error',
      message: `Zu ${plural(invoices.withoutXml, 'Rechnung', 'Rechnungen')} fehlt die maschinenlesbare Datei.`,
      hint: `Bitte ${settings.advisorLabel} informieren.`,
      target: 'documents',
    });
  } else if (invoices.all > 0) {
    findings.push({
      ruleId: 'TX1-PRF-005-XML',
      level: 'ok',
      message: 'Zu jeder Rechnung liegt die maschinenlesbare Datei vor.',
    });
  }
  return findings;
}

function moneyChecks({ overdue, billed }: DocumentTally): Finding[] {
  if (overdue.count === 0) {
    return billed
      ? [
          {
            ruleId: 'TX1-PRF-006-UEBERFAELLIG',
            level: 'ok',
            message: 'Keine Rechnung ist überfällig.',
          },
        ]
      : [];
  }
  return [
    {
      ruleId: 'TX1-PRF-006-UEBERFAELLIG',
      level: 'warning',
      message: `${plural(overdue.count, 'Rechnung ist', 'Rechnungen sind')} überfällig, zusammen ${fmtEUR(overdue.cents)}.`,
      hint: 'Ist das Geld schon da? Dann die Rechnung als bezahlt markieren. Sonst den Kunden erinnern.',
      target: 'documents',
    },
  ];
}

/**
 * TX1-STO-001: Geld zu einer stornierten Rechnung, das keine Rechnung trägt und
 * zu dem keine neue offen oder angefangen ist (`unclaimedPayments`). Fragen an
 * die Betreuung kennt die Prüfung nicht: Die Meldung bleibt auch nach „Weiß
 * nicht" stehen, für die Betreuung.
 */
function cancelledMoneyChecks({ unclaimed: money, settings }: HealthSource): Finding[] {
  if (money.length === 0) return [];
  const numbers = money.flatMap((doc) => (doc.number ? [doc.number] : []));
  const count = money.length;
  return [
    {
      ruleId: 'TX1-PRF-021-STORNO-GELD',
      level: 'warning',
      message: `Zu ${count === 1 ? 'einer stornierten Rechnung' : `${count} stornierten Rechnungen`} ist Geld eingegangen, das keine Rechnung trägt${
        numbers.length > 0 ? `: ${numbers.slice(0, 5).join(', ')}` : ''
      }.`,
      hint: `Auf der Belegseite einer Rechnung zuordnen, neu schreiben, als zurückgezahlt vermerken oder, wenn nie Geld kam, den Zahlungstag zurücknehmen. Wie das Geld gebucht wird, klärt ${settings.advisorLabel}.`,
      target: 'documents',
    },
  ];
}

function draftChecks({ oldDrafts }: DocumentTally): Finding[] {
  if (oldDrafts === 0) return [];
  return [
    {
      ruleId: 'TX1-PRF-007-ENTWUERFE',
      level: 'warning',
      message: `${plural(oldDrafts, 'Entwurf liegt', 'Entwürfe liegen')} seit über einer Woche.`,
      hint: 'Bitte fertigstellen oder löschen. Erst eine ausgestellte Rechnung zählt.',
      target: 'documents',
    },
  ];
}

function catalogChecks(input: HealthSource): Finding[] {
  const active = input.catalog.filter((item) => item.active);
  const undecided = active.filter((item) => !item.vat);
  const unapproved = active.filter((item) => item.vat && item.review.status !== 'approved');
  const findings: Finding[] = [];
  if (undecided.length > 0) {
    findings.push({
      ruleId: 'TX1-PRF-008-KATALOG',
      level: 'warning',
      message: `Bei ${plural(undecided.length, 'Leistung', 'Leistungen')} ist die Steuer noch nicht festgelegt.`,
      hint: `Das erledigt ${input.settings.advisorLabel}. Bis dahin sind diese Leistungen gesperrt.`,
      target: 'catalog',
    });
  }
  if (unapproved.length > 0) {
    findings.push({
      ruleId: 'TX1-PRF-009-FREIGABE',
      level: input.settings.strictApproval ? 'warning' : 'info',
      message: `${plural(unapproved.length, 'Leistung ist', 'Leistungen sind')} fachlich noch nicht freigegeben.`,
      hint: input.settings.strictApproval
        ? `Die Freigabe erteilt ${input.settings.advisorLabel}. Bis dahin sind diese Leistungen gesperrt.`
        : `Die Freigabe erteilt ${input.settings.advisorLabel}.`,
      target: 'catalog',
    });
  }
  if (findings.length === 0 && active.length > 0) {
    findings.push({
      ruleId: 'TX1-PRF-009-FREIGABE',
      level: 'ok',
      message: 'Alle Leistungen im Katalog sind steuerlich festgelegt und freigegeben.',
    });
  }
  return findings;
}

async function travelChecks(input: HealthSource, numbers: Numbers): Promise<Finding[]> {
  const findings: Finding[] = [];
  const changed: string[] = [];
  let count = 0;
  for await (const { statements, fileHashes, audit } of input.travelStatements) {
    const records = issueRecords(audit);
    const byDoc = filesByDocument(fileHashes);
    count += statements.length;
    for (const statement of statements) {
      // Auch die Fahrtkostenabrechnungen sind ausgestellte Belege mit eigenem Nummernkreis.
      addNumber(numbers, TRAVEL_SERIES, statement.issueDate, statement.number);
      const logged = records.get(statement.id);
      const pdf = byDoc.get(statement.id)?.find((file) => file.kind === 'pdf');
      if (
        (await travelStatementHash(statement)) !== statement.contentHash ||
        (logged?.contentHash !== undefined && logged.contentHash !== statement.contentHash) ||
        // Die PDF steht nicht im contentHash (sie druckt ihn), aber im Protokoll.
        (logged?.pdfSha256 !== undefined && logged.pdfSha256 !== pdf?.sha256)
      ) {
        changed.push(statement.number);
      }
    }
  }
  changed.sort();
  if (changed.length > 0) {
    findings.push({
      ruleId: 'TX1-PRF-011-FAHRTEN',
      level: 'error',
      message: `Fahrtkostenabrechnungen wurden nachträglich verändert: ${changed.slice(0, 5).join(', ')}.`,
      hint: `Bitte ${input.settings.advisorLabel} informieren.`,
      target: 'travel',
    });
  } else if (count > 0) {
    findings.push({
      ruleId: 'TX1-PRF-011-FAHRTEN',
      level: 'ok',
      message: 'Alle Fahrtkostenabrechnungen sind unverändert gespeichert.',
    });
  }

  const open = input.openTrips;
  if (open.length > 0 && !input.settings.mileageRateCents) {
    findings.push({
      ruleId: 'TX1-PRF-012-KILOMETERSATZ',
      level: 'warning',
      message: 'Für Ihre Fahrten ist noch kein Kilometersatz festgelegt.',
      hint: `Das erledigt ${input.settings.advisorLabel}. Bis dahin können Sie Fahrten eintragen, aber nicht abrechnen.`,
      target: 'travel',
    });
  }
  // Abgerechnet wird üblicherweise monatlich; nach sechs Wochen erinnert die Prüfung.
  const limit = addDays(input.today, -42);
  const waiting = open.filter((trip) => trip.date < limit);
  if (waiting.length > 0 && input.settings.mileageRateCents) {
    findings.push({
      ruleId: 'TX1-PRF-013-FAHRTEN-OFFEN',
      level: 'info',
      message: `${plural(waiting.length, 'Fahrt ist', 'Fahrten sind')} seit über sechs Wochen nicht abgerechnet.`,
      hint: 'Unter „Fahrten" auf „Abrechnen" tippen.',
      target: 'travel',
    });
  }
  return findings;
}

function inboundChecks(input: HealthSource): Finding[] {
  const product = input.productName ?? DEFAULT_PRODUCT_NAME;
  const findings: Finding[] = [];
  const waiting = input.inbound.filter(inboundWaiting);
  if (waiting.length > 0) {
    findings.push({
      ruleId: 'TX1-PRF-014-EINGANG',
      level: 'info',
      message: `${plural(waiting.length, 'Beleg wartet', 'Belege warten')} auf Ihre Antworten.`,
      hint: `Unter „Belege" zeigt ${product} den Beleg und fragt, was noch fehlt.`,
      target: 'inbound',
    });
  }
  // Was bei der Betreuung liegt, wird der Nutzerin nicht angemahnt (TX1-EIN-011).
  const overdue = input.inbound.filter(
    (invoice) => inboundOverdue(invoice, input.today) && !invoice.handedOver,
  );
  if (overdue.length > 0) {
    const sum = overdue.reduce((total, invoice) => total + inboundSignedCents(invoice), 0);
    // Fremde Währung ohne Betrag in Euro zählt in der Summe nicht mit; sie wird
    // eigens genannt, statt mit 0,00 € darin zu verschwinden.
    const foreign = overdue.filter(
      (invoice) => inboundForeign(invoice) && inboundEuroCents(invoice) === null,
    ).length;
    const counted = overdue.length - foreign;
    findings.push({
      ruleId: 'TX1-PRF-015-EINGANG-FAELLIG',
      level: 'warning',
      message:
        counted === 0
          ? `${plural(foreign, 'Eingangsrechnung in fremder Währung ist', 'Eingangsrechnungen in fremder Währung sind')} überfällig.`
          : `${plural(counted, 'Eingangsrechnung ist', 'Eingangsrechnungen sind')} überfällig, zusammen ${fmtEUR(sum)}${
              foreign > 0 ? `, dazu ${foreign === 1 ? 'eine' : foreign} in fremder Währung` : ''
            }.`,
      // Der überfällige Beleg liegt wieder auf dem Stapel; dort heißen die Antworten so.
      hint: 'Bezahlen. Dann unter „Belege" auf „Ja, heute bezahlt" tippen oder bei „Ja, an einem anderen Tag" den Tag angeben.',
      target: 'inbound',
    });
  }
  // Lastschriften fallen nicht unter 015, denn bezahlen muss sie nichts. Nach dem
  // Tag der Abbuchung fragt die Prüfung nach, damit eine geplatzte auffällt.
  const debits = input.inbound.filter(
    (invoice) => inboundDebitDue(invoice, input.today) && !invoice.handedOver,
  );
  if (debits.length > 0) {
    findings.push({
      ruleId: 'TX1-PRF-019-LASTSCHRIFT',
      level: 'info',
      message: `${plural(debits.length, 'Lastschrift ist', 'Lastschriften sind')} noch nicht als abgebucht vermerkt.`,
      hint: 'Auf dem Kontoauszug nachsehen und unter „Belege" den Tag der Abbuchung angeben.',
      target: 'inbound',
    });
  }
  const bank = input.bankQuestions ?? 0;
  if (bank > 0) {
    findings.push({
      ruleId: 'TX1-PRF-017-KONTOAUSZUG',
      level: 'info',
      message: `${plural(bank, 'Buchung vom Konto wartet', 'Buchungen vom Konto warten')} auf Ihre Antwort.`,
      hint: `Unter „Belege" fragt ${product} zu jeder Buchung, wozu sie gehört.`,
      target: 'inbound',
    });
  }
  // TX1-PRF-016 (bezahlt, ohne Konto) ist entfallen: Solche Belege warten schon
  // unter 014 auf die Frage „Wofür war das?", abgegebene liegen bei der Betreuung.
  return findings;
}

/** Die Gesamtprüfung eines Bestands, der schon ganz vorliegt. */
export function buildHealthReport({
  documents,
  audit,
  fileHashes,
  trips,
  travelStatements,
  ...rest
}: HealthInput): Promise<HealthReport> {
  return checkHealth({
    ...rest,
    documents: [{ documents, fileHashes, audit }],
    travelStatements: [{ statements: travelStatements, fileHashes, audit }],
    audit: [audit],
    openTrips: trips.filter((trip) => !trip.statementId),
    unclaimed: unclaimedPayments(documents),
  });
}

/** Die Gesamtprüfung eines Bestands, der in Blöcken kommt. */
export async function checkHealth(input: HealthSource): Promise<HealthReport> {
  const { settings } = input;
  const numbers: Numbers = new Map();
  const tally = await tallyDocuments(input, numbers);
  const travel = await travelChecks(input, numbers);
  const audit = await auditChecks(input);
  const now = await input.numbersNow?.();
  const findings = [
    ...sellerChecks(settings),
    ...moneyChecks(tally),
    ...cancelledMoneyChecks(input),
    ...draftChecks(tally),
    ...catalogChecks(input),
    ...numberChecks(numbers, input.lastNumbers, now, settings),
    ...audit,
    ...integrityChecks(tally, settings),
    ...travel,
    ...inboundChecks(input),
  ];
  if (settings.demo) {
    findings.push({
      ruleId: 'TX1-PRF-010-DEMO',
      level: 'info',
      message: 'Dieser Bestand enthält Beispieldaten.',
      hint: 'Die steuerlichen Zuordnungen der Beispiele sind fachlich nicht freigegeben.',
    });
  }
  const order = { error: 0, warning: 1, info: 2, ok: 3 } as const;
  findings.sort((a, b) => order[a.level] - order[b.level]);

  const errors = findings.filter((finding) => finding.level === 'error').length;
  const warnings = findings.filter((finding) => finding.level === 'warning').length;
  const status = errors > 0 ? 'problem' : warnings > 0 ? 'attention' : 'ok';
  const headline =
    status === 'ok'
      ? 'Alles in Ordnung.'
      : status === 'attention'
        ? `${plural(warnings, 'Punkt braucht', 'Punkte brauchen')} Ihre Aufmerksamkeit.`
        : `${plural(errors, 'Punkt muss', 'Punkte müssen')} geklärt werden.`;
  const waitingRuleIds = findings
    .filter((finding) => finding.level === 'info' && WAITING_RULES.includes(finding.ruleId))
    .map((finding) => finding.ruleId);
  const lead =
    status !== 'ok'
      ? 'Unten steht, was zu tun ist.'
      : waitingRuleIds.length > 0
        ? `${plural(waitingRuleIds.length, 'Sache wartet', 'Dinge warten')} noch auf Sie.`
        : 'Sie müssen gerade nichts tun.';
  return { status, headline, lead, waitingRuleIds, findings, checkedAt: input.checkedAt };
}
