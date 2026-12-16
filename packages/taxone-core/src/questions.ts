// =============================================================================
// Fragen an die betreuende Stelle.
//
// Die Nutzerin soll nie an einer Frage hängen bleiben. Was sie nicht weiß und
// was der Assistent nicht beantworten darf (alles Steuerliche), gibt sie ab:
// Die Frage liegt dann bei der betreuenden Stelle, und die Antwort erscheint
// bei ihr in taxone.
//
// Fachregel TX1-FRG-001 (docs/fachregeln.md).
// =============================================================================

export const MAX_QUESTION_CHARS = 1000;
export const MAX_ANSWER_CHARS = 4000;
/** Mehr offene Fragen nimmt taxone nicht an; dann hilft nur noch ein Gespräch. */
export const MAX_OPEN_QUESTIONS = 50;

export interface AdvisorQuestion {
  id: string;
  askedAt: string;
  /** Die Frage in den Worten der Nutzerin. */
  text: string;
  /** Beleg, zu dem die Frage gehört, mit einer Beschreibung vom Tag der Frage. */
  ref?: { kind: 'inbound' | 'document'; id: string; label: string };
  answer?: { text: string; at: string; by?: string };
  /** Wann die Nutzerin die Antwort gesehen hat. */
  seenAt?: string;
}

export function questionOpen(question: AdvisorQuestion): boolean {
  return !question.answer;
}

/** Beantwortet, aber von der Nutzerin noch nicht gesehen. */
export function questionUnseen(question: AdvisorQuestion): boolean {
  return !!question.answer && !question.seenAt;
}
