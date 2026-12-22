// =============================================================================
// Prüfung eines Belegs vor dem Ausstellen.
//
// Fachregel TX1-PFL-001 (docs/fachregeln.md): Pflichtangaben einer Rechnung
// nach § 14 Abs. 4 Satz 1 UStG. Jede Meldung ist ein Satz in einfacher Sprache
// und sagt, was zu tun ist. Fehler (`error`) verhindern das Ausstellen,
// Hinweise (`warning`) nicht.
//
// Die Prüfung ist bewusst regelbasiert und ohne Sprachmodell: Sie muss bei
// gleichem Beleg immer dasselbe Ergebnis liefern.
// =============================================================================

import { FIRST_YEAR, isIsoDate, isPlausibleDate, LAST_YEAR, yearOf, type IsoDate } from './dates';
import { lineDay, rateHasTwoDecimals, sameVat, vatComplete } from './editor-lines';
import { isValidIban } from './iban';
import { fmtEUR, fmtQuantity, multiply, percentOf } from './money';
import { charLabel, unprintable } from './pdf-charset';
import { priceInMode } from './pricing';
import { describeVat } from './tax';
import type {
  CatalogItem,
  Customer,
  Document,
  DocumentLine,
  Finding,
  PriceMode,
  Seller,
  Settings,
} from './types';
import { UNITS } from './types';

export interface CheckContext {
  settings: Settings;
  customer: Customer | null;
  catalog: readonly CatalogItem[];
  /** Stunden, die andere Belege für das Projekt dieses Belegs schon tragen (TX1-PRJ-002). */
  projectHoursUsed?: number;
  /**
   * Der heutige Tag. Nur mit ihm prüft die Prüfung das Belegdatum gegen heute
   * (TX1-PFL-003); ohne ihn entfallen diese Meldungen.
   */
  today?: IsoDate;
}

/**
 * Fachregel TX1-PFL-003: Ein Entwurf, dessen Datum die Nutzerin nicht selbst
 * gewählt hat, trägt den Tag, an dem er ausgestellt wird. Die Funktion zeigt
 * den Entwurf so, wie er an `day` ausgestellt würde; alles andere bleibt.
 */
export function asIssuedOn<T extends Pick<Document, 'status' | 'issueDate' | 'issueDateChosen'>>(
  doc: T,
  day: IsoDate,
): T {
  if (doc.status !== 'draft' || doc.issueDateChosen || doc.issueDate === day) return doc;
  return { ...doc, issueDate: day };
}

/** Stunden auf einem Beleg: Positionen, die nach Stunden berechnet werden. */
export const hoursOf = (doc: Pick<Document, 'lines'>): number =>
  doc.lines.reduce((sum, line) => (line.unit === 'HUR' ? sum + line.quantity : sum), 0);

/**
 * Stunden, die für ein Projekt schon auf Rechnungen stehen, Entwürfe
 * eingeschlossen. Stornierte Rechnungen und Angebote zählen nicht.
 */
export function projectHours(
  documents: readonly Document[],
  projectId: string,
  exceptId?: string,
): number {
  const sum = documents
    .filter(
      (doc) =>
        doc.kind === 'invoice' &&
        doc.projectId === projectId &&
        doc.id !== exceptId &&
        (doc.status === 'draft' || doc.status === 'open' || doc.status === 'paid'),
    )
    .reduce((total, doc) => total + hoursOf(doc), 0);
  return Math.round(sum * 1000) / 1000;
}

/**
 * TX1-PFL-001 Nr. 2: Steuernummer oder USt-IdNr. Eine Rechnung braucht sie.
 * Ein Angebot ist keine Rechnung; dort ist es nur ein Hinweis (Entwurf). Hat
 * die betreuende Stelle die Kennungen gesperrt, kann die Nutzerin sie nicht
 * selbst eintragen: Dann führt die Meldung nicht in die Einstellungen, sondern
 * sagt, wer sie einträgt.
 */
function taxIdFinding(settings: Settings, kind: Document['kind']): Finding {
  const offer = kind === 'offer';
  const hint = settings.lockTaxIds
    ? `Die Steuernummer trägt ${settings.advisorLabel} ein.${offer ? '' : ' Bis dahin können Sie die Rechnung als Entwurf speichern.'}`
    : offer
      ? 'Für Rechnungen brauchen Sie sie. Bitte in den Einstellungen eintragen.'
      : 'Bitte in den Einstellungen die Steuernummer oder die USt-IdNr. eintragen.';
  return {
    ruleId: 'TX1-PFL-001-NR2-STEUERNUMMER',
    level: offer ? 'warning' : 'error',
    message: offer
      ? 'Ihre Steuernummer fehlt noch. Auf dem Angebot steht sie dann nicht.'
      : 'Ihre Steuernummer fehlt noch.',
    hint,
    ...(settings.lockTaxIds ? {} : { target: 'settings' as const }),
  };
}

function sellerFindings(settings: Settings, kind: Document['kind']): Finding[] {
  const { seller } = settings;
  const findings: Finding[] = [];
  if (
    !seller.name.trim() ||
    !seller.street.trim() ||
    !seller.postalCode.trim() ||
    !seller.city.trim()
  ) {
    findings.push({
      ruleId: 'TX1-PFL-001-NR1-AUSSTELLER',
      level: 'error',
      message: 'Ihr eigener Name oder Ihre Anschrift fehlt noch.',
      hint: 'Bitte in den Einstellungen ergänzen.',
      target: 'settings',
    });
  }
  if (!seller.taxNumber?.trim() && !seller.vatId?.trim())
    findings.push(taxIdFinding(settings, kind));
  // Neue Eingaben prüft schon das Speichern. Eine ältere oder von der
  // Host-Anwendung vorbelegte IBAN kann trotzdem falsch sein; ausgestellt friert
  // sie ein. Ein Hinweis, kein Fehler: Das Ausstellen bleibt möglich.
  if (kind === 'invoice' && seller.iban?.trim() && !isValidIban(seller.iban)) {
    findings.push({
      ruleId: 'TX1-MON-003-IBAN',
      level: 'warning',
      message: 'Ihre IBAN stimmt nicht.',
      hint: 'Bitte in den Einstellungen noch einmal vom Kontoauszug abschreiben. Sonst steht sie falsch auf der Rechnung.',
      target: 'settings',
    });
  }
  return findings;
}

/**
 * Was einer XRechnung an eine Behörde von den eigenen Angaben fehlt
 * (TX1-ERE-004): Telefon und E-Mail für den Kontakt, die IBAN für die Zahlung.
 * Leer, wenn alles da ist. Gilt auch für den eingefrorenen Stand einer
 * ausgestellten Rechnung (`sellerSnapshot`).
 */
export function xrechnungSellerGaps(
  seller: Pick<Seller, 'phone' | 'email' | 'iban'>,
): { field: 'phone' | 'email' | 'iban'; label: string }[] {
  const gaps: { field: 'phone' | 'email' | 'iban'; label: string }[] = [];
  if (!seller.phone?.trim()) gaps.push({ field: 'phone', label: 'Ihre Telefonnummer' });
  if (!seller.email?.trim()) gaps.push({ field: 'email', label: 'Ihre E-Mail-Adresse' });
  if (!seller.iban?.trim()) gaps.push({ field: 'iban', label: 'Ihre IBAN' });
  return gaps;
}

const GAP_RULE = { phone: 'TELEFON', email: 'EMAIL', iban: 'IBAN' } as const;

/**
 * Fachregel TX1-ERE-004 (Entwurf): Eine Rechnung an eine deutsche Behörde geht
 * als XRechnung. Die entsteht aus dem Stand beim Ausstellen; was dann fehlt,
 * lässt sich nicht mehr nachtragen. Ohne Telefon, E-Mail oder IBAN wäre die
 * XRechnung unvollständig, deshalb verhindern sie das Ausstellen. Ohne
 * Leitweg-ID trägt sie ersatzweise E-Mail oder Namen (./einvoice/cii.ts); das
 * ist nur ein Hinweis, manche Stellen nehmen es an. Fehlt auch die E-Mail, hat
 * die XRechnung keine elektronische Adresse der Behörde: ebenfalls ein Hinweis,
 * der dann beides nennt.
 */
function publicBuyerFindings(doc: Document, customer: Customer | null, seller: Seller): Finding[] {
  if (doc.kind !== 'invoice' || customer?.kind !== 'public' || customer.countryIso !== 'DE')
    return [];
  const findings: Finding[] = xrechnungSellerGaps(seller).map((gap) => ({
    ruleId: `TX1-ERE-004-${GAP_RULE[gap.field]}`,
    level: 'error',
    message: `Für Rechnungen an Behörden fehlt noch ${gap.label}.`,
    hint: 'Die XRechnung verlangt sie. Bitte in den Einstellungen eintragen.',
    target: 'settings',
  }));
  if (!customer.buyerReference?.trim() && !customer.email?.trim()) {
    findings.push({
      ruleId: 'TX1-ERE-004-ADRESSE',
      level: 'warning',
      message: `Für die XRechnung an ${customer.name.trim() || 'diese Behörde'} fehlt eine elektronische Adresse.`,
      hint: 'Bitte beim Kunden die Leitweg-ID oder eine E-Mail-Adresse ergänzen. Nach dem Ausstellen lässt sich das nicht mehr nachtragen.',
      target: 'customer',
      refId: customer.id,
    });
  } else if (!customer.buyerReference?.trim()) {
    findings.push({
      ruleId: 'TX1-ERE-004-LEITWEG',
      level: 'warning',
      message: `Bei ${customer.name.trim() || 'dieser Behörde'} fehlt die Leitweg-ID.`,
      hint: 'Sie steht im Auftrag der Behörde. Nach dem Ausstellen lässt sie sich nicht mehr nachtragen.',
      target: 'customer',
      refId: customer.id,
    });
  }
  return findings;
}

function customerFindings(customer: Customer | null): Finding[] {
  if (!customer) {
    return [
      {
        ruleId: 'TX1-PFL-001-NR1-EMPFAENGER',
        level: 'error',
        message: 'Es ist noch kein Kunde ausgewählt.',
        hint: 'Bitte wählen Sie, an wen der Beleg geht.',
        target: 'customer',
      },
    ];
  }
  if (
    !customer.name.trim() ||
    !customer.street.trim() ||
    !customer.postalCode.trim() ||
    !customer.city.trim()
  ) {
    return [
      {
        ruleId: 'TX1-PFL-001-NR1-EMPFAENGER',
        level: 'error',
        message: `Bei ${customer.name || 'diesem Kunden'} fehlt die vollständige Anschrift.`,
        hint: 'Bitte Straße, Postleitzahl und Ort beim Kunden ergänzen.',
        target: 'customer',
        refId: customer.id,
      },
    ];
  }
  return [];
}

function lineFindings(lines: readonly DocumentLine[], context: CheckContext): Finding[] {
  if (lines.length === 0) {
    return [
      {
        ruleId: 'TX1-PFL-001-NR5-LEISTUNG',
        level: 'error',
        message: 'Der Beleg hat noch keine Leistung.',
        hint: 'Bitte wählen Sie mindestens eine Leistung aus.',
        target: 'lines',
      },
    ];
  }
  const findings: Finding[] = [];
  // Was eine Leistung im Katalog betrifft, meldet die Prüfung einmal, nicht für
  // jede Position: Eine Sammelrechnung der Tagesfrage trägt dieselbe Leistung oft.
  const reported = new Set<string>();
  const once = (key: string): boolean => !reported.has(key) && !!reported.add(key);
  for (const line of lines) {
    const label = line.name.trim() || 'Eine Position';
    if (!line.name.trim()) {
      findings.push({
        ruleId: 'TX1-PFL-001-NR5-LEISTUNG',
        level: 'error',
        message: 'Eine Position hat keine Bezeichnung.',
        target: 'lines',
        refId: line.id,
      });
    }
    if (!(line.quantity > 0)) {
      findings.push({
        ruleId: 'TX1-PFL-001-NR5-MENGE',
        level: 'error',
        message: `${label}: Die Menge fehlt.`,
        hint: 'Bitte eine Menge größer als null eintragen.',
        target: 'lines',
        refId: line.id,
      });
    }
    if (!(line.unit in UNITS)) {
      findings.push({
        ruleId: 'TX1-PFL-001-NR5-EINHEIT',
        level: 'error',
        message: `${label}: Die Einheit ist unbekannt.`,
        target: 'lines',
        refId: line.id,
      });
    }
    if (line.unitPriceCents < 0) {
      findings.push({
        ruleId: 'TX1-PFL-001-NR7-ENTGELT',
        level: 'error',
        message: `${label}: Der Preis darf nicht negativ sein.`,
        target: 'lines',
        refId: line.id,
      });
    }
    const item = line.catalogItemId
      ? context.catalog.find((entry) => entry.id === line.catalogItemId)
      : undefined;
    // Beim Ausstellen gilt die Steuer des Katalogs (TX1-KAT-001). Hat die
    // betreuende Stelle sie zurückgenommen, trägt auch die alte Kopie an der
    // Position nicht mehr, gleich ob mit oder ohne strenge Freigabe. Legt der
    // Katalog sie fest, zählt nur er: Auch eine unvollständige alte Kopie an der
    // Position ersetzt das Ausstellen durch seine; die Prüfung weist darauf hin.
    const catalogVatOpen = !!item && !vatComplete(item.vat);
    const vatOpen = item ? catalogVatOpen : !vatComplete(line.vat);
    if (vatOpen) {
      // Je Leistung einmal; eine freie Position meldet sich selbst.
      if (!line.catalogItemId || once(`steuer-offen:${line.catalogItemId}`)) {
        findings.push({
          ruleId: 'TX1-PFL-001-NR8-STEUER',
          level: 'error',
          message: `${label}: Die steuerliche Behandlung ist noch nicht festgelegt.`,
          hint: `Das legt ${context.settings.advisorLabel} im Leistungskatalog fest.`,
          target: 'catalog',
          refId: line.catalogItemId ?? line.id,
        });
      }
    } else if (item?.vat && !sameVat(line.vat, item.vat) && once(`steuer:${item.id}`)) {
      findings.push({
        ruleId: 'TX1-KAT-001-STEUER',
        level: 'warning',
        message: `${label}: Im Katalog gilt jetzt ${describeVat(item.vat)}. Die Summen sind damit neu berechnet.`,
        hint: `Das hat ${context.settings.advisorLabel} so festgelegt.`,
        target: 'lines',
        refId: line.id,
      });
    }
    // Eine Leistung, die nicht mehr angeboten wird, kann trotzdem erbracht sein.
    if (item && !item.active && once(`inaktiv:${item.id}`)) {
      findings.push({
        ruleId: 'TX1-KAT-001-INAKTIV',
        level: 'warning',
        message: `${label}: Diese Leistung ist nicht mehr im Angebot.`,
        hint: 'Sie wird trotzdem berechnet. Wurde sie nicht erbracht, nehmen Sie die Position heraus.',
        target: 'lines',
        refId: line.id,
      });
    }
    // Ohne festgelegte Steuer gibt es nichts freizugeben; das sagt schon die Meldung oben.
    if (
      item &&
      !catalogVatOpen &&
      item.review.status !== 'approved' &&
      once(`freigabe:${item.id}`)
    ) {
      findings.push({
        ruleId: 'TX1-KAT-001-FREIGABE',
        level: context.settings.strictApproval ? 'error' : 'warning',
        message: `${label}: Die Leistung ist im Katalog noch nicht freigegeben.`,
        hint: `Die Freigabe erteilt ${context.settings.advisorLabel}.`,
        target: 'catalog',
        refId: item.id,
      });
    }
    if (!line.catalogItemId) {
      findings.push({
        ruleId: 'TX1-KAT-002-FREIE-POSITION',
        level: context.settings.strictApproval ? 'error' : 'warning',
        message: `${label}: Diese Position stammt nicht aus dem Leistungskatalog.`,
        hint: 'Für freie Positionen ist die Steuer nicht geprüft.',
        target: 'lines',
        refId: line.id,
      });
    }
  }
  return findings;
}

/** Was zu tun ist, wenn eine Jahreszahl nicht stimmen kann. */
const yearHint = (today?: IsoDate): string =>
  `Bitte das Jahr vierstellig eingeben${today ? `, etwa ${yearOf(today)}` : ''}.`;

/**
 * Belegdatum: Pflichtangabe (TX1-PFL-001 Nr. 3) und Plausibilität
 * (TX1-PFL-003). Ein Datum in der Zukunft oder mit unmöglicher Jahreszahl
 * verhindert das Ausstellen, denn Nummer und Jahr ließen sich danach nicht
 * mehr ändern. Ein zurückliegendes Datum ist nur ein Hinweis.
 */
function issueDateFindings(doc: Document, today?: IsoDate): Finding[] {
  if (!isIsoDate(doc.issueDate)) {
    return [
      {
        ruleId: 'TX1-PFL-001-NR3-DATUM',
        level: 'error',
        message: 'Das Belegdatum fehlt.',
        target: 'dates',
      },
    ];
  }
  const label = doc.kind === 'offer' ? 'Das Angebotsdatum' : 'Das Rechnungsdatum';
  const year = yearOf(doc.issueDate);
  if (year < FIRST_YEAR) {
    return [
      {
        ruleId: 'TX1-PFL-003-JAHR',
        level: 'error',
        message: `${label} hat das Jahr ${year}. Das stimmt wohl nicht.`,
        hint: yearHint(today),
        target: 'dates',
      },
    ];
  }
  if (!today || doc.issueDate === today) return [];
  if (doc.issueDate > today) {
    return [
      {
        ruleId: 'TX1-PFL-003-ZUKUNFT',
        level: 'error',
        message: `${label} liegt in der Zukunft.`,
        hint: 'Ein Beleg trägt den Tag, an dem er ausgestellt wird. Bitte heute oder einen früheren Tag wählen.',
        target: 'dates',
      },
    ];
  }
  return [
    {
      ruleId: 'TX1-PFL-003-RUECKDATIERT',
      level: 'warning',
      message:
        year === yearOf(today)
          ? `${label} liegt vor heute.`
          : `${label} liegt im Jahr ${year}. Der Beleg bekommt dann eine Nummer aus ${year}.`,
      hint: 'Üblich ist der Tag des Ausstellens. Ein früheres Datum nur, wenn es so sein muss.',
      target: 'dates',
    },
  ];
}

/**
 * TX1-PFL-003 für den Tag jeder Position (TX1-PRJ-003), an Rechnung und Angebot:
 * Aus dem Angebot wandert er in die Rechnung und von dort in den
 * Leistungsnachweis. Einen Tag nur im Text der Position („am 05.01.0027") hat
 * jemand selbst geschrieben, vielleicht zu etwas anderem: Dazu nur ein Hinweis.
 */
function lineDayFindings(lines: readonly DocumentLine[]): Finding[] {
  return lines.flatMap((line, index): Finding[] => {
    const day = lineDay(line);
    if (!day || isPlausibleDate(day)) return [];
    const label = line.name.trim() || `Position ${index + 1}`;
    const where = { target: 'lines' as const, refId: line.id };
    return [
      line.date
        ? {
            ruleId: 'TX1-PFL-003-JAHR',
            level: 'error',
            message: `${label}: Der Tag der Leistung liegt im Jahr ${yearOf(day)}. Das stimmt wohl nicht.`,
            hint: 'Bitte nehmen Sie die Position heraus und fügen Sie sie mit dem richtigen Tag neu hinzu.',
            ...where,
          }
        : {
            ruleId: 'TX1-PFL-003-JAHR',
            level: 'warning',
            message: `${label}: In der Anmerkung steht ein Tag aus dem Jahr ${yearOf(day)}.`,
            hint: 'Ist das der Tag der Leistung, stimmt das Jahr wohl nicht. Bitte prüfen.',
            ...where,
          },
    ];
  });
}

function dateFindings(doc: Document, today?: IsoDate): Finding[] {
  const findings = [...issueDateFindings(doc, today), ...lineDayFindings(doc.lines)];
  if (doc.kind === 'offer') return findings;

  const period = doc.servicePeriod;
  let serviceComplete = true;
  if (period) {
    if (!isIsoDate(period.start) || !isIsoDate(period.end) || period.start > period.end) {
      serviceComplete = false;
      findings.push({
        ruleId: 'TX1-PFL-001-NR6-LEISTUNGSZEIT',
        level: 'error',
        message: 'Der Leistungszeitraum ist unvollständig oder endet vor dem Beginn.',
        target: 'dates',
      });
    }
  } else if (!doc.serviceDate || !isIsoDate(doc.serviceDate)) {
    serviceComplete = false;
    findings.push({
      ruleId: 'TX1-PFL-001-NR6-LEISTUNGSZEIT',
      level: 'error',
      message: 'Es fehlt, wann die Leistung erbracht wurde.',
      hint: 'Bitte einen Tag oder einen Zeitraum angeben.',
      target: 'dates',
    });
  }
  const serviceEnd = period?.end ?? doc.serviceDate;
  const serviceYear = Math.min(...[period?.start, serviceEnd].filter(isIsoDate).map(yearOf));
  const serviceEndYear = serviceEnd && isIsoDate(serviceEnd) ? yearOf(serviceEnd) : serviceYear;
  const oddYear =
    serviceYear < FIRST_YEAR ? serviceYear : serviceEndYear > LAST_YEAR ? serviceEndYear : null;
  if (serviceComplete && oddYear !== null) {
    findings.push({
      ruleId: 'TX1-PFL-003-JAHR',
      level: 'error',
      message: `Die Leistung ist auf das Jahr ${oddYear} datiert. Das stimmt wohl nicht.`,
      hint: yearHint(today),
      target: 'dates',
    });
  }
  if (serviceEnd && isIsoDate(serviceEnd) && isIsoDate(doc.issueDate)) {
    if (serviceEnd > doc.issueDate) {
      findings.push({
        ruleId: 'TX1-PFL-002-VORAUSRECHNUNG',
        level: 'warning',
        message: 'Die Leistung liegt nach dem Rechnungsdatum.',
        hint: 'Das ist nur richtig, wenn Sie im Voraus abrechnen.',
        target: 'dates',
      });
    } else if (
      serviceYear >= FIRST_YEAR &&
      yearOf(doc.issueDate) >= FIRST_YEAR &&
      serviceEnd < `${yearOf(doc.issueDate) - 1}${doc.issueDate.slice(4)}`
    ) {
      // Ein Jahr zurück, als Text verglichen: Der 29. Februar braucht so keine Sonderregel.
      findings.push({
        ruleId: 'TX1-PFL-003-LEISTUNG-ALT',
        level: 'warning',
        message: 'Die Leistung liegt mehr als ein Jahr vor dem Rechnungsdatum.',
        hint: 'Bitte prüfen Sie die Jahreszahlen.',
        target: 'dates',
      });
    }
  }
  return findings;
}

/**
 * Fachregel TX1-PRJ-001: Hat der Kunde Projekte, gehört jeder Beleg zu einem
 * davon. Ohne die Angabe kann der Kunde die Rechnung keinem Fall zuordnen.
 */
function projectFindings(doc: Document, customer: Customer | null): Finding[] {
  const all = customer?.projects ?? [];
  // Ein Projekt, das der Beleg schon trägt, gilt weiter, auch wenn es inzwischen abgeschlossen ist.
  if (
    all.every((project) => project.archived) ||
    all.some((project) => project.id === doc.projectId)
  ) {
    return [];
  }
  return [
    {
      ruleId: 'TX1-PRJ-001-PROJEKT',
      level: 'error',
      message: 'Für diesen Kunden muss das Projekt genannt werden.',
      hint: 'Wählen Sie unter dem Kunden das Projekt, zu dem der Beleg gehört.',
      target: 'customer',
    },
  ];
}

/**
 * Fachregel TX1-PRJ-002: Hat das Projekt bewilligte Stunden, warnt taxone, wenn
 * der Beleg sie überschreitet. Ausstellen lässt er sich trotzdem.
 */
function budgetFindings(doc: Document, context: CheckContext): Finding[] {
  const project = context.customer?.projects?.find((entry) => entry.id === doc.projectId);
  if (!project?.budgetHours || doc.kind !== 'invoice') return [];
  const total = Math.round(((context.projectHoursUsed ?? 0) + hoursOf(doc)) * 1000) / 1000;
  if (total <= project.budgetHours) return [];
  return [
    {
      ruleId: 'TX1-PRJ-002-KONTINGENT',
      level: 'warning',
      message: `Für „${project.label}" sind ${fmtQuantity(project.budgetHours)} Stunden bewilligt. Mit diesem Beleg sind es ${fmtQuantity(total)}.`,
      hint: 'Klären Sie mit dem Kunden, ob er mehr Stunden bewilligt.',
      target: 'lines',
    },
  ];
}

/**
 * Zeichen, die die Schrift der PDF nicht kennt, etwa Emojis (TX1-DES-001): je
 * Stelle ein Fehler, bevor eine Nummer vergeben ist. Sonst scheiterte erst das
 * Ausstellen, ohne zu sagen, wo. Geprüft wird, was die PDF druckt. Nichts wird
 * still entfernt; Steuerzeichen, etwa aus Word kopiert, sind kein Fehler
 * (./pdf-charset.ts). Die Kennung nennt die Stelle, damit Regel und Bezug
 * jede Meldung eindeutig machen.
 */
function charFindings(doc: Document, context: CheckContext): Finding[] {
  const findings: Finding[] = [];
  const check = (
    place: 'ANGABEN' | 'KUNDE' | 'PROJEKT' | 'POSITION' | 'ANMERKUNG' | 'TEXT',
    field: string,
    texts: ReadonlyArray<string | undefined>,
    target: NonNullable<Finding['target']>,
    refId?: string,
  ) => {
    const chars = [...new Set(texts.flatMap((text) => (text ? unprintable(text) : [])))];
    if (chars.length === 0) return;
    const one = chars.length === 1;
    findings.push({
      ruleId: `TX1-DES-001-ZEICHEN-${place}`,
      level: 'error',
      message: `${field}: ${one ? 'Dieses Zeichen lässt' : 'Diese Zeichen lassen'} sich im PDF nicht darstellen: ${chars.slice(0, 8).map(charLabel).join(' ')}.`,
      hint: `Bitte ${one ? 'das Zeichen' : 'die Zeichen'} ersetzen oder löschen, zum Beispiel ein Emoji durch ein Wort.`,
      target,
      ...(refId ? { refId } : {}),
    });
  };
  const { seller } = context.settings;
  // Die BIC druckt die PDF nur zusammen mit der IBAN.
  check(
    'ANGABEN',
    'Ihre Angaben',
    [
      seller.name,
      seller.ownerName,
      seller.street,
      seller.postalCode,
      seller.city,
      seller.phone,
      seller.email,
      seller.taxNumber,
      seller.vatId,
      seller.iban ? seller.bic : undefined,
    ],
    'settings',
  );
  const { customer } = context;
  if (customer) {
    // Ansprechperson, USt-IdNr. und Leitweg-ID druckt die PDF nur bei der Art, zu der sie gehören.
    check(
      'KUNDE',
      'Kunde',
      [
        customer.name,
        customer.kind === 'private' ? undefined : customer.contactName,
        customer.street,
        customer.postalCode,
        customer.city,
        customer.kind === 'business' ? customer.vatId : undefined,
        customer.kind === 'public' ? customer.buyerReference : undefined,
      ],
      'customer',
      customer.id,
    );
    // Beim Ausstellen gilt das Projekt in der Fassung des Kunden.
    const project = customer.projects?.find((entry) => entry.id === doc.projectId) ?? doc.project;
    check('PROJEKT', 'Projekt', [project?.label, project?.reference], 'customer', customer.id);
  }
  // Dieselbe Bezeichnung an vielen Positionen (Sammelentwurf) meldet die Prüfung einmal.
  const names = new Set<string>();
  doc.lines.forEach((line, index) => {
    if (!names.has(line.name)) {
      names.add(line.name);
      check('POSITION', `Position ${index + 1}`, [line.name], 'lines', line.id);
    }
    check('ANMERKUNG', `Anmerkung zu Position ${index + 1}`, [line.description], 'lines', line.id);
  });
  check('TEXT', 'Text unter dem Beleg', [doc.notes], 'notes');
  return findings;
}

/**
 * TX1-KAT-003: Der Einzelpreis steht in ganzen Cent. Gilt der Katalogpreis im
 * anderen Preismodus als der Beleg, ist er je Einheit gerundet, und mit der Menge
 * wächst die Abweichung vom Katalogpreis mal Menge. Gemeldet wird je Leistung nur,
 * was diese Rundung ausmacht: Ein Cent, der auch beim Umrechnen des ganzen Betrags
 * bliebe, zählt nicht. Eigene Preise sind keine Katalogpreise.
 */
function roundingFindings(doc: Document, context: CheckContext): Finding[] {
  const findings: Finding[] = [];
  for (const item of context.catalog) {
    const { vat, price } = item;
    if (!vatComplete(vat) || vat.kind !== 'taxable' || price.mode === doc.priceMode) continue;
    const unitCents = priceInMode(item, doc.priceMode);
    const lines = doc.lines.filter(
      (line) => line.catalogItemId === item.id && line.unitPriceCents === unitCents,
    );
    const sum = (cents: number) =>
      lines.reduce((total, line) => total + multiply(cents, line.quantity), 0);
    const actual = sum(unitCents);
    const agreed = sum(price.cents);
    const rate = vat.ratePercent;
    const exact = priceInMode({ price: { cents: agreed, mode: price.mode }, vat }, doc.priceMode);
    if (actual === exact) continue;
    const withVat = (cents: number, mode: PriceMode) =>
      fmtEUR(mode === 'gross' ? cents : cents + percentOf(cents, rate));
    findings.push({
      ruleId: 'TX1-KAT-003-RUNDUNG',
      level: 'warning',
      message: `${item.name.trim() || 'Eine Position'}: Der Preis je Einheit ist beim Umrechnen gerundet. Mit Steuer sind es ${withVat(actual, doc.priceMode)} statt ${withVat(agreed, price.mode)}.`,
      hint: `Im Katalog steht der Preis ${price.mode === 'gross' ? 'mit' : 'ohne'} Steuer, dieser Beleg rechnet ${price.mode === 'gross' ? 'ohne' : 'mit'}. Soll es genau aufgehen, kann ${context.settings.advisorLabel} den Preis im Katalog anders festlegen.`,
      target: 'lines',
      refId: lines[0]!.id,
    });
  }
  return findings;
}

/** Alle Meldungen zu einem Beleg; ohne `error` darf er ausgestellt werden. */
export function checkDocument(doc: Document, context: CheckContext): Finding[] {
  return [
    ...customerFindings(context.customer),
    ...projectFindings(doc, context.customer),
    ...budgetFindings(doc, context),
    ...lineFindings(doc.lines, context),
    ...roundingFindings(doc, context),
    ...dateFindings(doc, context.today),
    ...sellerFindings(context.settings, doc.kind),
    ...publicBuyerFindings(doc, context.customer, context.settings.seller),
    ...charFindings(doc, context),
  ];
}

export function hasErrors(findings: readonly Finding[]): boolean {
  return findings.some((finding) => finding.level === 'error');
}

/** Ob eine Katalogleistung auf einen Beleg gesetzt werden darf. */
export function catalogItemUsable(item: CatalogItem, settings: Settings): boolean {
  if (!item.active || !vatComplete(item.vat)) return false;
  return !settings.strictApproval || item.review.status === 'approved';
}

/** Warum eine Katalogleistung noch nicht verwendbar ist (oder `null`). */
export function catalogItemBlocker(item: CatalogItem, settings: Settings): string | null {
  if (!item.active) return 'Nicht mehr im Angebot';
  if (!item.vat) return 'Steuer noch nicht festgelegt';
  if (item.vat.kind === 'exempt' && !item.vat.reason.trim()) return 'Befreiungsgrund fehlt';
  // Ein Satz von 0 % ist nicht festgelegt, einer wie 7,125 % lässt sich nicht ausweisen (TX1-KAT-001).
  if (
    item.vat.kind === 'taxable' &&
    item.vat.ratePercent > 0 &&
    !rateHasTwoDecimals(item.vat.ratePercent)
  ) {
    return 'Steuersatz hat mehr als zwei Nachkommastellen';
  }
  if (!vatComplete(item.vat)) return 'Steuersatz fehlt';
  if (settings.strictApproval && item.review.status !== 'approved') return 'Noch nicht freigegeben';
  return null;
}

// ----- Geld stornierter Rechnungen (TX1-STO-001) ------------------------------------

/**
 * Die Rechnungen, die über Storno und Neuschreiben zusammengehören
 * (`replacesDocumentId`): von der ersten Rechnung bis zu allen, die sie neu
 * schreiben, auch über mehrere Stornos und mehrere Neuschriften hinweg.
 */
export function rewriteFamily(documents: readonly Document[], doc: Document): Document[] {
  const invoices = documents.filter((entry) => entry.kind === 'invoice');
  const byId = new Map(invoices.map((entry) => [entry.id, entry]));
  const parentOf = (entry: Document) =>
    entry.replacesDocumentId ? byId.get(entry.replacesDocumentId) : undefined;
  let root = byId.get(doc.id) ?? doc;
  const up = new Set([root.id]);
  for (let parent = parentOf(root); parent && !up.has(parent.id); parent = parentOf(parent)) {
    up.add(parent.id);
    root = parent;
  }
  const children = new Map<string, Document[]>();
  for (const entry of invoices) {
    if (!entry.replacesDocumentId) continue;
    const bucket = children.get(entry.replacesDocumentId);
    if (bucket) bucket.push(entry);
    else children.set(entry.replacesDocumentId, [entry]);
  }
  const family = [root];
  const seen = new Set([root.id]);
  for (let index = 0; index < family.length; index += 1) {
    for (const child of children.get(family[index]!.id) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      family.push(child);
    }
  }
  return family;
}

/**
 * Das Geld, das in einer Familie (`rewriteFamily`) zu einer inzwischen
 * stornierten Rechnung eingegangen ist und das noch keine Rechnung trägt: die
 * zuletzt bezahlte stornierte Rechnung. Hat eine neue Rechnung das Geld
 * übernommen („Ja, am …") und ist dann selbst storniert worden, ist es ihres.
 * `null`, wenn es keins gibt, wenn eine Rechnung der Familie bezahlt ist (sie
 * trägt das Geld, sonst zählte es doppelt), wenn die Rückzahlung vermerkt ist
 * oder wenn das Geld zu einer anderen Rechnung gehört (`paymentToDocumentId`).
 * Diese Zuordnung gilt, solange die andere Rechnung das Geld trägt: Verliert sie
 * ihre Zahlung (`markUnpaid`), nimmt der Fachkern die Zuordnung mit zurück.
 */
export function unclaimedPaymentOf(family: readonly Document[]): Document | null {
  if (family.some((doc) => doc.status === 'paid')) return null;
  let latest: Document | null = null;
  for (const doc of family) {
    if (doc.status !== 'cancelled' || !doc.paidAt) continue;
    const later =
      !latest ||
      doc.paidAt > latest.paidAt! ||
      (doc.paidAt === latest.paidAt && doc.createdAt > latest.createdAt);
    if (later) latest = doc;
  }
  return latest && !latest.refundedAt && !latest.paymentToDocumentId ? latest : null;
}

/**
 * Stornierte Rechnungen mit Geld, über das noch niemand entschieden hat: Keine
 * Rechnung der Familie trägt es, es ist nicht als zurückgezahlt oder einer
 * anderen Rechnung zugeordnet vermerkt, und es gibt keine offene oder
 * angefangene Neuschrift. Die fragt selbst danach
 * (`earlierPayment`). Je Familie höchstens eine, die älteste Zahlung zuerst.
 * Dann fragt taxone die Nutzerin, was mit dem Geld ist: gehört zu einer anderen
 * Rechnung, richtige Rechnung schreiben, zurückgezahlt, kam gar nicht oder eine
 * Frage an die betreuende Stelle.
 */
export function unclaimedPayments(documents: readonly Document[]): Document[] {
  const result: Document[] = [];
  const done = new Set<string>();
  for (const doc of documents) {
    if (doc.kind !== 'invoice' || doc.status !== 'cancelled' || !doc.paidAt || done.has(doc.id))
      continue;
    const family = rewriteFamily(documents, doc);
    for (const member of family) done.add(member.id);
    if (family.some((member) => member.status === 'open' || member.status === 'draft')) continue;
    const money = unclaimedPaymentOf(family);
    if (money) result.push(money);
  }
  return result.sort((a, b) => (a.paidAt! < b.paidAt! ? -1 : a.paidAt! > b.paidAt! ? 1 : 0));
}
