import type { BankList } from './bank-service';
import { BANK_PAGE, pageInfo, type PageInfo } from './pages';

/** Der Kontoauszug, wie ihn eine Seite bekommt (TX1-LST-001): höchstens `BANK_PAGE` Fragen. */
export interface BankPage extends BankList {
  /** Welche Fragen `questions` enthält und wie viele es insgesamt sind. */
  questionPage: PageInfo;
  /** So viele Buchungen warten insgesamt auf einen Beleg vom Stapel; `pending` ist begrenzt. */
  pendingCount: number;
}

/** Nimmt aus der ganzen Liste die Fragen einer Seite, die älteste Buchung zuerst. */
export function bankPage(list: BankList, page?: number): BankPage {
  const questionPage = pageInfo(list.questions.length, page, BANK_PAGE);
  const start = (questionPage.page - 1) * BANK_PAGE;
  return {
    ...list,
    questions: list.questions.slice(start, start + BANK_PAGE),
    pending: list.pending.slice(0, BANK_PAGE),
    questionPage,
    pendingCount: list.pending.length,
  };
}
