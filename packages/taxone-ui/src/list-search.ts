// Was die Adresse einer Liste über Seite und Filter sagt (TX1-LST-001). `paths`
// baut die Adressen, die Host-Anwendung liest sie auf ihrer Seite wieder ein.
// Keine Suchbegriffe: Ein Name gehört nicht in eine Adresse, die in Verlauf und
// Protokollen stehen bleibt.

import { DOCUMENT_STATES, LIST_PAGE, type DocumentState } from '@taxone/core/client';

const STATE_WORD: Record<DocumentState, string> = {
  open: 'offen',
  overdue: 'ueberfaellig',
  done: 'erledigt',
  draft: 'entwurf',
};

/** Welcher Ausschnitt einer Belegliste; ohne Angaben die erste Seite von allem. */
export interface DocumentListView {
  state?: DocumentState | null;
  year?: number | null;
  page?: number;
}

/** Die Zusätze einer Adresse, wie Next sie der Seite gibt (`await searchParams`). */
export type SearchParams = Record<string, string | string[] | undefined>;

const searchOf = (entries: Array<[string, string | null]>): string => {
  const set = entries.filter((entry): entry is [string, string] => entry[1] !== null);
  return set.length > 0 ? `?${new URLSearchParams(set).toString()}` : '';
};

const pageWord = (page: number | undefined): string | null =>
  page !== undefined && page > 1 ? String(page) : null;

export const documentListSearch = ({ state, year, page }: DocumentListView): string =>
  searchOf([
    ['ansicht', state ? STATE_WORD[state] : null],
    ['jahr', year ? String(year) : null],
    ['seite', pageWord(page)],
  ]);

export const bankSearch = (page: number): string => searchOf([['konto', pageWord(page)]]);

export const pileSearch = (limit: number, topId?: string | null): string =>
  searchOf([
    ['stapel', limit > LIST_PAGE ? String(limit) : null],
    ['beleg', topId ?? null],
  ]);

/** Eine ganze Zahl aus der Adresse; alles andere zählt als nicht angegeben. */
function numberIn(params: SearchParams, key: string, digits: number): number | undefined {
  const value = params[key];
  return typeof value === 'string' && new RegExp(`^[1-9]\\d{0,${digits - 1}}$`).test(value)
    ? Number(value)
    : undefined;
}

/** Liest `ansicht`, `jahr` und `seite`; Unbekanntes fällt weg, statt die Seite scheitern zu lassen. */
export function readDocumentList(params: SearchParams): DocumentListView {
  const state = DOCUMENT_STATES.find((entry) => STATE_WORD[entry] === params['ansicht']);
  const year = numberIn(params, 'jahr', 4);
  const page = numberIn(params, 'seite', 6);
  return { ...(state ? { state } : {}), ...(year ? { year } : {}), ...(page ? { page } : {}) };
}

/** Die Seite der Fragen zum Kontoauszug (`konto`). */
export const readBankPage = (params: SearchParams): { page?: number } => {
  const page = numberIn(params, 'konto', 6);
  return page ? { page } : {};
};

/** Wie viele Belege der Stapel mitbringt (`stapel`) und welcher sicher dabei ist (`beleg`). */
export function readPile(params: SearchParams): { limit?: number; topId?: string } {
  const limit = numberIn(params, 'stapel', 4);
  const topId = params['beleg'];
  return {
    ...(limit ? { limit } : {}),
    ...(typeof topId === 'string' && topId ? { topId } : {}),
  };
}

/** Seite der Fahrten und der Abrechnungen; ohne Angaben je die erste. */
export interface TravelPages {
  page?: number;
  statementPage?: number;
}

export const travelSearch = ({ page, statementPage }: TravelPages): string =>
  searchOf([
    ['seite', pageWord(page)],
    ['abrechnungen', pageWord(statementPage)],
  ]);

/** Die Seiten der Fahrten (`seite`) und der Abrechnungen (`abrechnungen`). */
export function readTravelPages(params: SearchParams): TravelPages {
  const page = numberIn(params, 'seite', 6);
  const statementPage = numberIn(params, 'abrechnungen', 6);
  return { ...(page ? { page } : {}), ...(statementPage ? { statementPage } : {}) };
}
