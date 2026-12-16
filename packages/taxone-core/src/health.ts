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

function numberChecks(input: HealthInput): Finding[] {
  const bySeries = new Map<string, number[]>();
  const add = (key: string, number: string) => {
    const no = Number(/(\d+)$/.exec(number)?.[1]);
    bySeries.set(key, [...(bySeries.get(key) ?? []), no]);
  };
  for (const doc of input.documents) {
    if (doc.number)
      add(`${doc.kind === 'offer' ? 'offer' : 'invoice'}:${yearOf(doc.issueDate)}`, doc.number);
  }
  // Auch die Fahrtkostenabrechnungen sind ausgestellte Belege mit eigenem Nummernkreis.
  for (const statement of input.travelStatements) {
    add(`${TRAVEL_SERIES}:${yearOf(statement.issueDate)}`, statement.number);
  }
  const problems: string[] = [];
  for (const [key, numbers] of bySeries) {
    // Ohne zuletzt vergebene Nummer prüft die Folge bis zur höchsten vorhandenen;
    // dann fiele nur eine fehlende letzte Nummer nicht auf.
    const last = input.lastNumbers[key] ?? Math.max(...numbers);
    const unique = new Set(numbers);
    const complete =
      unique.size === numbers.length &&
      numbers.length === last &&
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
        hint: `Bitte ${input.settings.advisorLabel} informieren.`,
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
async function auditChecks(input: HealthInput): Promise<Finding[]> {
  if ((await brokenAuditLink(input.audit)) !== null) {
    return [
      {
        ruleId: 'TX1-PRF-018-PROTOKOLL',
        level: 'error',
        message: 'Das Änderungsprotokoll ist nicht mehr lückenlos.',
        hint: `Bitte ${input.settings.advisorLabel} informieren.`,
      },
    ];
  }
  return input.audit.length > 0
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
const HASH_BLOCK = 256;

async function integrityChecks(input: HealthInput): Promise<Finding[]> {
  const issued = input.documents.filter((doc) => doc.number);
  if (issued.length === 0) return [];
  const records = issueRecords(input.audit);
  const byDoc = filesByDocument(input.fileHashes);
  const changed: string[] = [];
  const withoutXml: string[] = [];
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
        changed.push(doc.number!);
      }
      const hasXml = (byDoc.get(doc.id) ?? []).some((file) => file.kind === 'xml');
      if (doc.kind !== 'offer' && !hasXml) withoutXml.push(doc.number!);
    }
  }
  const findings: Finding[] = [];
  if (changed.length > 0) {
    findings.push({
      ruleId: 'TX1-PRF-004-UNVERAENDERT',
      level: 'error',
      message: `Ausgestellte Belege wurden nachträglich verändert: ${changed.slice(0, 5).join(', ')}.`,
      hint: `Bitte ${input.settings.advisorLabel} informieren.`,
      target: 'documents',
    });
  } else {
    findings.push({
      ruleId: 'TX1-PRF-004-UNVERAENDERT',
      level: 'ok',
      message: 'Alle ausgestellten Belege sind unverändert gespeichert.',
    });
  }
  if (withoutXml.length > 0) {
    findings.push({
      ruleId: 'TX1-PRF-005-XML',
      level: 'error',
      message: `Zu ${plural(withoutXml.length, 'Rechnung', 'Rechnungen')} fehlt die maschinenlesbare Datei.`,
      hint: `Bitte ${input.settings.advisorLabel} informieren.`,
      target: 'documents',
    });
  } else if (issued.some((doc) => doc.kind !== 'offer')) {
    findings.push({
      ruleId: 'TX1-PRF-005-XML',
      level: 'ok',
      message: 'Zu jeder Rechnung liegt die maschinenlesbare Datei vor.',
    });
  }
  return findings;
}

function moneyChecks(input: HealthInput): Finding[] {
  const overdue = input.documents.filter(
    (doc) =>
      doc.kind === 'invoice' && doc.status === 'open' && !!doc.dueDate && doc.dueDate < input.today,
  );
  if (overdue.length === 0) {
    return input.documents.some((doc) => doc.kind === 'invoice' && doc.number)
      ? [
          {
            ruleId: 'TX1-PRF-006-UEBERFAELLIG',
            level: 'ok',
            message: 'Keine Rechnung ist überfällig.',
          },
        ]
      : [];
  }
  const sum = overdue.reduce((total, doc) => total + (doc.totals?.grossCents ?? 0), 0);
  return [
    {
      ruleId: 'TX1-PRF-006-UEBERFAELLIG',
      level: 'warning',
      message: `${plural(overdue.length, 'Rechnung ist', 'Rechnungen sind')} überfällig, zusammen ${fmtEUR(sum)}.`,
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
function cancelledMoneyChecks(input: HealthInput): Finding[] {
  const money = unclaimedPayments(input.documents);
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
      hint: `Auf der Belegseite einer Rechnung zuordnen, neu schreiben, als zurückgezahlt vermerken oder, wenn nie Geld kam, den Zahlungstag zurücknehmen. Wie das Geld gebucht wird, klärt ${input.settings.advisorLabel}.`,
      target: 'documents',
    },
  ];
}

function draftChecks(input: HealthInput): Finding[] {
  const limit = addDays(input.today, -7);
  const old = input.documents.filter(
    (doc) => doc.status === 'draft' && doc.updatedAt.slice(0, 10) < limit,
  );
  if (old.length === 0) return [];
  return [
    {
      ruleId: 'TX1-PRF-007-ENTWUERFE',
      level: 'warning',
      message: `${plural(old.length, 'Entwurf liegt', 'Entwürfe liegen')} seit über einer Woche.`,
      hint: 'Bitte fertigstellen oder löschen. Erst eine ausgestellte Rechnung zählt.',
      target: 'documents',
    },
  ];
}

function catalogChecks(input: HealthInput): Finding[] {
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

async function travelChecks(input: HealthInput): Promise<Finding[]> {
  const findings: Finding[] = [];
  const changed: string[] = [];
  const records = issueRecords(input.audit);
  const byDoc = filesByDocument(input.fileHashes);
  for (const statement of input.travelStatements) {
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
  if (changed.length > 0) {
    findings.push({
      ruleId: 'TX1-PRF-011-FAHRTEN',
      level: 'error',
      message: `Fahrtkostenabrechnungen wurden nachträglich verändert: ${changed.slice(0, 5).join(', ')}.`,
      hint: `Bitte ${input.settings.advisorLabel} informieren.`,
      target: 'travel',
    });
  } else if (input.travelStatements.length > 0) {
    findings.push({
      ruleId: 'TX1-PRF-011-FAHRTEN',
      level: 'ok',
      message: 'Alle Fahrtkostenabrechnungen sind unverändert gespeichert.',
    });
  }

  const open = input.trips.filter((trip) => !trip.statementId);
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

function inboundChecks(input: HealthInput): Finding[] {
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

export async function buildHealthReport(input: HealthInput): Promise<HealthReport> {
  const findings = [
    ...sellerChecks(input.settings),
    ...moneyChecks(input),
    ...cancelledMoneyChecks(input),
    ...draftChecks(input),
    ...catalogChecks(input),
    ...numberChecks(input),
    ...(await auditChecks(input)),
    ...(await integrityChecks(input)),
    ...(await travelChecks(input)),
    ...inboundChecks(input),
  ];
  if (input.settings.demo) {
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
