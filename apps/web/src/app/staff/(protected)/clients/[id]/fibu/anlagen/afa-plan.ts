// =============================================================================
// AfA-Plan nach Wirtschaftsjahren und die Buchung offener Zeilen (C2, C3)
// Fachkatalog: im Dienst FIBU-AFA-001, FIBU-POST-BALANCE-001 (ungeprüfte Entwürfe)
//
// fibu nennt den Plan je Kalendermonat; das Monatsende bestimmt das Wirtschaftsjahr.
// Gerechnet wird hier nichts Fachliches: Die Beträge kommen aus dem Plan, die Buchung
// summiert die gewählten Zeilen. Sie ist unbar und nennt ihre Zeilen
// (`depreciationLineIds`); weicht die Summe ab, weist fibu sie ab.
// =============================================================================

import { centAus, dezimalAus, manuelleBuchungBody, MONATE } from '@taxtronik/fibu-contract/anzeige';
import type { AnlagegutDetail } from './anlage-angaben';

export type AfaZeile = AnlagegutDetail['lines'][number];

/** Wirtschaftsjahr eines Betriebs aus `uebersichtLesen`. */
export interface Wirtschaftsjahr {
  readonly id: string;
  readonly year: number;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly lockedAt: string | null;
}

export interface Planjahr {
  readonly schluessel: string;
  readonly titel: string;
  /** `null`: In fibu gibt es dieses Wirtschaftsjahr (noch) nicht. */
  readonly jahr: Wirtschaftsjahr | null;
  readonly zeilen: readonly AfaZeile[];
  readonly offen: readonly AfaZeile[];
  readonly summe: string;
  readonly gebucht: string;
}

/** Letzter Tag des Monats einer Zeile (`JJJJ-MM-TT`). */
export function monatsende({ year, month }: Pick<AfaZeile, 'year' | 'month'>): string {
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

export const monatText = ({ year, month }: Pick<AfaZeile, 'year' | 'month'>): string =>
  `${MONATE[month - 1] ?? String(month)} ${String(year)}`;

export function summeDer(zeilen: readonly Pick<AfaZeile, 'amount'>[]): string {
  return dezimalAus(zeilen.reduce((summe, zeile) => summe + (centAus(zeile.amount) ?? 0), 0));
}

/** Titel eines Jahres, das fibu noch nicht führt: Beginn nach dem Beginnmonat des Betriebs. */
function berechnetesJahr({ year, month }: AfaZeile, beginnmonat: number): string {
  if (beginnmonat === 1) return String(year);
  const beginn = month >= beginnmonat ? year : year - 1;
  return `${String(beginn)}/${String(beginn + 1)}`;
}

/** Plan je Wirtschaftsjahr, aufsteigend. */
export function planNachJahren(
  zeilen: readonly AfaZeile[],
  jahre: readonly Wirtschaftsjahr[],
  beginnmonat: number,
): readonly Planjahr[] {
  const gruppen = new Map<string, { jahr: Wirtschaftsjahr | null; zeilen: AfaZeile[] }>();
  const sortiert = [...zeilen].sort((a, b) => a.year - b.year || a.month - b.month);
  for (const zeile of sortiert) {
    const tag = monatsende(zeile);
    const jahr = jahre.find(({ startsOn, endsOn }) => startsOn <= tag && tag <= endsOn) ?? null;
    const schluessel = jahr?.id ?? berechnetesJahr(zeile, beginnmonat);
    const gruppe = gruppen.get(schluessel);
    if (gruppe) gruppe.zeilen.push(zeile);
    else gruppen.set(schluessel, { jahr, zeilen: [zeile] });
  }
  return [...gruppen].map(([schluessel, gruppe]) => ({
    schluessel,
    titel: gruppe.jahr ? String(gruppe.jahr.year) : schluessel,
    ...gruppe,
    offen: gruppe.zeilen.filter((zeile) => zeile.bookingEntryId === null),
    summe: summeDer(gruppe.zeilen),
    gebucht: summeDer(gruppe.zeilen.filter((zeile) => zeile.bookingEntryId !== null)),
  }));
}

/** Jahr, dessen offene AfA sich buchen lässt: in fibu angelegt und nicht gesperrt. */
export type BuchbaresJahr = Planjahr & { readonly jahr: Wirtschaftsjahr };

export function buchbareJahre(plan: readonly Planjahr[]): readonly BuchbaresJahr[] {
  return plan.filter(
    (eintrag): eintrag is BuchbaresJahr =>
      eintrag.jahr !== null && eintrag.jahr.lockedAt === null && eintrag.offen.length > 0,
  );
}

/**
 * Vorgabe „bis einschließlich“: der letzte offene Monat bis heute (Berliner Tag),
 * sonst der früheste offene. Der laufende Monat zählt mit; sein Monatsende, das
 * Buchungsdatum, kann deshalb noch bevorstehen. Beide stehen änderbar im Formular.
 */
export function vorgabeBisMonat(offen: readonly AfaZeile[], heute: string): string {
  const monat = heute.slice(0, 7);
  const faellig = offen.filter((zeile) => monatsende(zeile).slice(0, 7) <= monat);
  const zeile = faellig.at(-1) ?? offen[0];
  return zeile ? monatsende(zeile) : '';
}

/** Buchungstag: das Monatsende, begrenzt auf das Wirtschaftsjahr. */
export function buchungstag(bis: string, jahr: Pick<Wirtschaftsjahr, 'startsOn' | 'endsOn'>) {
  if (bis < jahr.startsOn) return jahr.startsOn;
  return bis > jahr.endsOn ? jahr.endsOn : bis;
}

export interface AfaBuchung {
  readonly businessUnitId: string;
  readonly assetId: string;
  readonly zeilen: readonly AfaZeile[];
  readonly afaKonto: string;
  readonly anlagekonto: string;
  readonly reference: string;
  readonly postingDate: string;
  readonly description: string;
  /** Vorhandener Entwurf oder Name eines neuen Stapels. */
  readonly ziel: { readonly batchId: string } | { readonly label: string };
}

/** Body für `buchungErfassen`: AfA-Konto an Anlagekonto, unbar, mit den Zeilen des Plans. */
export function afaBuchungBody(buchung: AfaBuchung) {
  const summe = summeDer(buchung.zeilen);
  const leer = { debit: '', credit: '', taxCode: '', description: '' };
  const { target: _stapel, ...body } = manuelleBuchungBody(
    buchung.businessUnitId,
    '',
    {
      reference: buchung.reference,
      postingDate: buchung.postingDate,
      documentDate: '',
      serviceDate: '',
      description: buchung.description,
      invoiceFields: {},
      euerRule: 'NON_CASH',
      paymentDate: '',
    },
    [
      { ...leer, key: 'soll', accountCode: buchung.afaKonto, debit: summe },
      {
        ...leer,
        key: 'haben',
        accountCode: buchung.anlagekonto,
        credit: summe,
        assetId: buchung.assetId,
      },
    ],
  );
  return {
    ...body,
    target:
      'batchId' in buchung.ziel
        ? { kind: 'BATCH' as const, batchId: buchung.ziel.batchId }
        : { kind: 'CUSTOM' as const, label: buchung.ziel.label.trim() },
    depreciationLineIds: buchung.zeilen.map((zeile) => zeile.id),
  };
}
