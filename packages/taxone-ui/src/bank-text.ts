// Was die Fragen zum Kontoauszug sagen (TX1-BNK-001), in den Worten der
// Nutzerin. Getrennt von bank-view.tsx, damit Tests jede Art von Frage erreichen.

import type { BankAnswer, BankDone, BankQuestion } from '@taxone/core';

type Asked = Pick<
  BankQuestion,
  'amountCents' | 'kind' | 'reversal' | 'reversedOn' | 'declined' | 'duplicate'
>;

/** Die Frage zu einer Buchung, in den Worten der Nutzerin. */
export function wording(question: Asked, product: string): { title: string; hint?: string } {
  const incoming = question.amountCents > 0;
  // Rückbuchung und Gegenstück: Einzelheiten nennt der Hinweis des Kerns (`note`).
  // Die gezeigte Buchung ist selbst die Rückbuchung; zurückgebucht wurde eine andere.
  if (question.reversal) return { title: 'Das ist eine Rückbuchung der Bank.' };
  if (question.reversedOn) return { title: 'Diese Zahlung hat die Bank später zurückgebucht.' };
  // Vielleicht steht sie schon da: Um Rechnung oder Beleg geht es erst nach der Antwort.
  if (question.duplicate) return { title: 'Ist das dieselbe Buchung?' };
  if (question.kind === 'confirm') {
    return {
      title: incoming
        ? 'Ist das die Zahlung für diese Rechnung?'
        : 'Gehört diese Abbuchung zu diesem Beleg?',
    };
  }
  if (question.kind === 'choose') {
    return {
      title: incoming
        ? 'Welche Rechnung wurde damit bezahlt?'
        : 'Zu welchem Beleg gehört diese Abbuchung?',
    };
  }
  // Abgelehnt oder gelöst, passt aber noch: Etwas Passendes gibt es, nur kein Ja dazu. Die
  // Frage bleibt offen wie die Antworten vorn; „Doch: …" steht zweitrangig darunter (TX1-BNK-001).
  if ((question.declined?.length ?? 0) > 0) {
    return { title: incoming ? 'Wofür kam dieses Geld?' : 'Wozu gehört diese Abbuchung?' };
  }
  return incoming
    ? {
        title: 'Wofür kam dieses Geld?',
        hint: `${product} findet keine offene Rechnung über diesen Betrag.`,
      }
    : { title: 'Zu dieser Abbuchung fehlt der Beleg. Haben Sie ihn?' };
}

/** Das Nein zum einzigen Vorschlag. */
export const declineTitle = ({ duplicate }: Pick<BankQuestion, 'duplicate'>): string =>
  duplicate ? 'Nein, es sind zwei Zahlungen' : 'Nein, etwas anderes';

/**
 * „Rückgängig" nach dem Lösen: dieselbe Antwort noch einmal. `null`, wo es sie
 * nicht gibt: Eine Frage an die betreuende Stelle stellt taxone nicht zweimal.
 */
export function redoAnswer(entry: Pick<BankDone, 'kind' | 'refId'>): BankAnswer | null {
  switch (entry.kind) {
    case 'invoice':
    case 'inbound':
    case 'duplicate':
      return entry.refId ? { type: 'link', refId: entry.refId } : null;
    case 'private':
      return { type: 'private' };
    case 'reversed':
      return { type: 'reversed' };
    default:
      return null;
  }
}
