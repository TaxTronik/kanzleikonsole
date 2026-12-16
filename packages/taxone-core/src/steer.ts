// =============================================================================
// Der nächste Schritt.
//
// Die Nutzerin soll nie überlegen müssen, was als Nächstes dran ist. Aus dem
// Bestand bildet taxone genau einen Schritt, den wichtigsten, und zeigt ihn auf
// der Startseite. Die Reihenfolge ist fest:
//
//   0. eine laufende Fahrt: „Sind Sie angekommen?" (./travel.ts)
//   1. die Tagesfrage, wenn für einen Tag die Antwort fehlt (./daily.ts)
//      danach eine vergessene Fahrt (über zwölf Stunden alt): nachtragen oder verwerfen
//   2. Belege, die auf ein paar Tipps warten (Zuordnung)
//   3. Buchungen vom Kontoauszug, die eine Antwort brauchen (./bank.ts)
//   4. eine eigene Rechnung, die überfällig zu bezahlen ist; danach eine
//      Lastschrift, deren Tag vorbei ist: „Abgebucht?" (Bezahlen muss sie die nicht)
//   5. ein Kunde, der überfällig ist
//   5a. Geld zu einer stornierten Rechnung, das keine Rechnung trägt (TX1-STO-001)
//   6. der Monatslauf, wenn für eine Serie der Entwurf des Monats fehlt (./monthly.ts)
//   7. ein Entwurf, der seit über einer Woche unverändert liegt (der älteste zuerst);
//      ein Entwurf, in dem die Tagesfrage noch Einheiten sammelt, zählt nicht
//   8. Fahrten, die seit über einem Monat nicht abgerechnet sind, sofern der
//      Kilometersatz festgelegt ist (ohne ihn geht kein Abrechnen; den fehlenden
//      Satz meldet die Gesamtprüfung, TX1-PRF-012)
//
// Gibt es nichts davon, sagt taxone das auch: Dann ist nichts zu tun.
// =============================================================================

import { DEFAULT_PRODUCT_NAME } from './brand';
import { addDays, fmtDate, todayInGermany, type IsoDate } from './dates';
import { fmtEUR, type Cents } from './money';

export interface NextStep {
  kind:
    | 'drive'
    | 'today'
    | 'sort'
    | 'bank'
    | 'pay'
    | 'remind'
    | 'month'
    | 'draft'
    | 'travel'
    | 'none';
  title: string;
  text: string;
  /** Beschriftung des Knopfs; `null`, wenn nichts zu tun ist. */
  action: string | null;
  /** Wohin der Knopf führt; die Oberfläche macht daraus eine Adresse. */
  target:
    | 'drive'
    | 'daily'
    | 'assignment'
    | 'inboundItem'
    | 'document'
    | 'editDocument'
    | 'monthly'
    | 'travel'
    | null;
  refId?: string;
  /**
   * Ein Name in Titel oder Text, der vom Beleg oder aus dem Bestand stammen kann
   * (Lieferant, Kunde, Startort). Der Assistent setzt ihn in Anführungszeichen
   * (./assistant.ts, `stepLine`).
   */
  name?: string;
}

/** Eine Eingangsrechnung, um die es im Schritt geht. */
interface InboundFact {
  id: string;
  supplierName: string;
  cents: Cents;
  dueDate: IsoDate;
  /** Betrag in fremder Währung, solange kein Euro-Betrag eingetragen ist. */
  amountText?: string;
}

export interface SteerFacts {
  today: IsoDate;
  /** Wie das Programm heißt; ohne Angabe der Standardname (./brand.ts). */
  productName?: string;
  /**
   * Die laufende Fahrt zwischen „Losfahren" und „Angekommen". `stale`: über
   * zwölf Stunden alt (`driveIsStale` in ./travel.ts). Fehlt die Angabe, gilt
   * eine Fahrt als vergessen, die vor gestern begonnen hat.
   */
  drive?: { startedAt: string; fromName: string | null; stale?: boolean } | null;
  /** Der älteste Tag, zu dem die Antwort auf die Tagesfrage fehlt. */
  dailyDay?: IsoDate | null;
  /** Feste Termine an diesem Tag: Dann fragt taxone, ob alles wie geplant war. */
  dailyPlanned?: number;
  /** Belege, die auf die Nutzerin warten. */
  waiting: number;
  /** Buchungen vom Kontoauszug, zu denen taxone eine Frage hat. */
  bankQuestions?: number;
  /** Serien, für die der Entwurf des anstehenden Monats fehlt. */
  seriesDue?: { monthLabel: string; count: number } | null;
  /** Überfällige Eingangsrechnungen, die dringendste zuerst. */
  overdueInbound: ReadonlyArray<InboundFact>;
  /**
   * Lastschriften, deren Tag vorbei ist, ohne dass sie als abgebucht vermerkt
   * sind (`inboundDebitDue` in ./inbound.ts), die älteste zuerst.
   */
  debitDueInbound?: ReadonlyArray<InboundFact>;
  /** Überfällige eigene Rechnungen, die älteste zuerst. */
  overdueInvoices: ReadonlyArray<{
    id: string;
    customerName: string;
    cents: Cents;
    dueDate: IsoDate;
  }>;
  /**
   * Entwürfe. `customerName` ist `null`, wenn noch kein Kunde gewählt ist.
   * Mit `updatedAt` zählt ein Entwurf erst, wenn er seit über einer Woche
   * unverändert liegt; ohne die Angabe zählt er sofort.
   */
  drafts: ReadonlyArray<{
    id: string;
    kind: 'invoice' | 'offer' | 'cancellation';
    customerName: string | null;
    updatedAt?: string;
  }>;
  /** Tage der Fahrten, die noch nicht abgerechnet sind. */
  openTripDates: readonly IsoDate[];
  /**
   * Ob der Kilometersatz festgelegt ist. `false`: Fahrten lassen sich nicht
   * abrechnen, also gibt es dazu keinen Schritt. Ohne Angabe gilt er als festgelegt.
   */
  mileageRateSet?: boolean;
  /** Geld zu stornierten Rechnungen, über das noch niemand entschieden hat (`unclaimedPayments` in ./checks.ts, TX1-STO-001), die älteste Zahlung zuerst. */
  unclaimedPayments?: ReadonlyArray<{
    id: string;
    number: string | null;
    customerName: string;
    paidAt: IsoDate;
    cents: Cents;
  }>;
}

/** „heute", „gestern" oder „am Samstag, 14.11." */
function dayWords(day: IsoDate, today: IsoDate): string {
  if (day === today) return 'heute';
  if (day === addDays(today, -1)) return 'gestern';
  const weekday = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', weekday: 'long' }).format(
    new Date(`${day}T00:00:00Z`),
  );
  return `am ${weekday}, ${fmtDate(day).slice(0, 6)}`;
}

/** „14:05 Uhr", an einem anderen Tag mit Datum davor. */
function clockWords(stamp: string, today: IsoDate): string {
  const at = new Date(stamp);
  const time = new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin',
    hour: '2-digit',
    minute: '2-digit',
  }).format(at);
  const day = todayInGermany(at);
  return day === today ? `${time} Uhr` : `dem ${fmtDate(day).slice(0, 6)}, ${time} Uhr`;
}

/** „von heute", „von gestern" oder „vom 14.11." */
function sinceWords(day: IsoDate, today: IsoDate): string {
  if (day === today) return 'von heute';
  if (day === addDays(today, -1)) return 'von gestern';
  return `vom ${fmtDate(day).slice(0, 6)}`;
}

/** Ein Entwurf zählt erst, wenn er seit über einer Woche unverändert liegt (wie TX1-PRF-007). */
function draftDue(updatedAt: string | undefined, today: IsoDate): boolean {
  return updatedAt === undefined || updatedAt.slice(0, 10) < addDays(today, -7);
}

export function nextStepOf(facts: SteerFacts): NextStep {
  const product = facts.productName ?? DEFAULT_PRODUCT_NAME;
  // Eine vergessene Fahrt hat keine Eile mehr; sie wartet hinter der Tagesfrage.
  const forgotten =
    !!facts.drive &&
    (facts.drive.stale ??
      todayInGermany(new Date(facts.drive.startedAt)) < addDays(facts.today, -1));
  // Eine laufende Fahrt geht allem vor: Sie ist jetzt, und danach weiß es niemand mehr.
  if (facts.drive && !forgotten) {
    return {
      kind: 'drive',
      title: 'Sind Sie angekommen?',
      text: `Unterwegs seit ${clockWords(facts.drive.startedAt, facts.today)}${
        facts.drive.fromName ? `, Start: ${facts.drive.fromName}` : ''
      }. Ein Tipp, und ${product} trägt die Fahrt ein.`,
      action: 'Angekommen',
      target: 'drive',
      ...(facts.drive.fromName ? { name: facts.drive.fromName } : {}),
    };
  }
  // Zuerst die Tagesfrage: Sie kostet einen Tipp, und morgen weiß es niemand mehr.
  if (facts.dailyDay) {
    const planned = facts.dailyPlanned ?? 0;
    return {
      kind: 'today',
      title:
        planned > 0
          ? `War ${dayWords(facts.dailyDay, facts.today)} alles wie geplant?`
          : `Hatten Sie ${dayWords(facts.dailyDay, facts.today)} Einheiten?`,
      text:
        planned > 0
          ? `${planned === 1 ? '1 fester Termin' : `${planned} feste Termine`}. Ein Tipp genügt.`
          : facts.dailyDay === facts.today
            ? `Ein Tipp genügt. Die Rechnungen bereitet ${product} vor.`
            : 'Für diesen Tag fehlt noch Ihre Antwort. Ein Tipp genügt.',
      action: 'Antworten',
      target: 'daily',
      refId: facts.dailyDay,
    };
  }
  if (facts.drive) {
    const day = todayInGermany(new Date(facts.drive.startedAt));
    return {
      kind: 'drive',
      title: `Fahrt ${sinceWords(day, facts.today)} noch eintragen?`,
      text: `„Losfahren" um ${clockWords(facts.drive.startedAt, day)}${
        facts.drive.fromName ? `, Start: ${facts.drive.fromName}` : ''
      }; „Angekommen" fehlt. Tragen Sie die Fahrt nach oder verwerfen Sie sie.`,
      action: 'Nachtragen',
      target: 'drive',
      ...(facts.drive.fromName ? { name: facts.drive.fromName } : {}),
    };
  }
  if (facts.waiting > 0) {
    return {
      kind: 'sort',
      title:
        facts.waiting === 1 ? '1 Beleg wartet auf Sie' : `${facts.waiting} Belege warten auf Sie`,
      text: 'Je Beleg ein paar Tipps: wofür es war und ob es bezahlt ist.',
      action: 'Jetzt erledigen',
      target: 'assignment',
    };
  }
  // Vor dem Mahnen: Was der Kontoauszug als bezahlt zeigt, muss niemand mehr anmahnen.
  const bank = facts.bankQuestions ?? 0;
  if (bank > 0) {
    return {
      kind: 'bank',
      title:
        bank === 1
          ? '1 Buchung vom Konto braucht Ihre Antwort'
          : `${bank} Buchungen vom Konto brauchen Ihre Antwort`,
      text: 'Je Buchung ein Tipp: wozu sie gehört.',
      action: 'Jetzt erledigen',
      target: 'assignment',
    };
  }
  const bill = facts.overdueInbound[0];
  if (bill) {
    return {
      kind: 'pay',
      title: `Bitte bezahlen: ${bill.supplierName || 'eine Rechnung'}`,
      text: `${bill.amountText ?? fmtEUR(bill.cents)} waren am ${fmtDate(bill.dueDate)} fällig. Haben Sie schon überwiesen? Dann vermerken Sie es dort.`,
      action: 'Rechnung ansehen',
      target: 'inboundItem',
      refId: bill.id,
      ...(bill.supplierName ? { name: bill.supplierName } : {}),
    };
  }
  // Eine Lastschrift bezahlt sie nicht selbst. Nach dem Tag wird nur nachgefragt,
  // damit eine geplatzte Abbuchung auffällt (wie TX1-PRF-019). Die Art bleibt
  // 'pay', denn die Oberfläche kennt zu jeder Art ein Bild (home-view.tsx).
  const debit = facts.debitDueInbound?.[0];
  if (debit) {
    return {
      kind: 'pay',
      title: `Abgebucht? ${debit.supplierName || 'eine Lastschrift'}`,
      text: `${debit.amountText ?? fmtEUR(debit.cents)} sollten am ${fmtDate(debit.dueDate)} abgebucht werden. Steht der Betrag auf dem Kontoauszug? Dann vermerken Sie es beim Beleg.`,
      action: 'Beleg ansehen',
      target: 'inboundItem',
      refId: debit.id,
      ...(debit.supplierName ? { name: debit.supplierName } : {}),
    };
  }
  const late = facts.overdueInvoices[0];
  if (late) {
    return {
      kind: 'remind',
      title: `${late.customerName} hat noch nicht bezahlt`,
      text: `${fmtEUR(late.cents)}, fällig seit ${fmtDate(late.dueDate)}. Fragen Sie freundlich nach, oder vermerken Sie den Geldeingang.`,
      action: 'Rechnung ansehen',
      target: 'document',
      refId: late.id,
      ...(late.customerName ? { name: late.customerName } : {}),
    };
  }
  const money = facts.unclaimedPayments?.[0];
  if (money) {
    return {
      kind: 'remind',
      title: `Was ist mit dem Geld von ${money.customerName}?`,
      text: `${fmtEUR(money.cents)} kamen am ${fmtDate(money.paidAt)} zur stornierten Rechnung${money.number ? ` ${money.number}` : ''}. Einer Rechnung zuordnen, neu schreiben, zurückgezahlt, nie gekommen oder nachfragen: Ein Tipp genügt.`,
      action: 'Rechnung ansehen',
      target: 'document',
      refId: money.id,
      name: money.customerName,
    };
  }
  if (facts.seriesDue && facts.seriesDue.count > 0) {
    const { count, monthLabel } = facts.seriesDue;
    return {
      kind: 'month',
      title: `Monatslauf für ${monthLabel}`,
      text:
        count === 1
          ? `1 Rechnung wiederholt sich jeden Monat. ${product} bereitet sie vor. Ausstellen müssen Sie sie selbst.`
          : `${count} Rechnungen wiederholen sich jeden Monat. ${product} bereitet sie vor. Ausstellen müssen Sie sie selbst.`,
      action: 'Zum Monatslauf',
      target: 'monthly',
    };
  }
  // Ein Entwurf, in dem die Tagesfrage noch sammelt, ändert sich laufend und zählt
  // nicht. Erst ein liegen gebliebener wird gemeldet, der älteste zuerst.
  const draft = facts.drafts
    .filter((entry) => entry.kind !== 'cancellation' && draftDue(entry.updatedAt, facts.today))
    .sort((a, b) => {
      const [x, y] = [a.updatedAt ?? '', b.updatedAt ?? ''];
      return x < y ? -1 : x > y ? 1 : 0;
    })[0];
  if (draft) {
    const offer = draft.kind === 'offer';
    return {
      kind: 'draft',
      title: `${offer ? 'Ein angefangenes Angebot' : 'Eine angefangene Rechnung'} wartet`,
      text: !draft.customerName
        ? 'Der Kunde fehlt noch. Wählen Sie ihn beim Weiterschreiben aus.'
        : offer
          ? `Für ${draft.customerName}. Stellen Sie es aus, wenn es fertig ist.`
          : `Für ${draft.customerName}. Stellen Sie sie aus, wenn Sie abrechnen möchten.`,
      action: 'Weiterschreiben',
      target: 'editDocument',
      refId: draft.id,
      ...(draft.customerName ? { name: draft.customerName } : {}),
    };
  }
  const limit = addDays(facts.today, -31);
  const old = facts.openTripDates.filter((date) => date < limit);
  if (old.length > 0 && facts.mileageRateSet !== false) {
    const count = facts.openTripDates.length;
    return {
      kind: 'travel',
      title: count === 1 ? '1 Fahrt abrechnen' : `${count} Fahrten abrechnen`,
      text: 'Die älteste liegt über einen Monat zurück. Ein Tipp auf „Jetzt abrechnen" genügt.',
      action: 'Zu den Fahrten',
      target: 'travel',
    };
  }
  return {
    kind: 'none',
    title: 'Alles erledigt',
    text: `Im Moment braucht ${product} nichts von Ihnen. Neue Belege werfen Sie einfach hinein.`,
    action: null,
    target: null,
  };
}
