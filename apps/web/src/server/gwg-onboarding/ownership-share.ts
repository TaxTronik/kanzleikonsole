import { alsZahltext } from '@/lib/betrag';

/**
 * GWG-SELF-ONBOARDING-001, GWG-BENEFICIAL-OWNERS-001: Der Anteil ist im
 * öffentlichen Formular ein Freitextfeld. Als Prozentwert zählt nur eine
 * eindeutige Prozentangabe; Brüche, Beträge und Umschreibungen bleiben
 * unverändert als Angabe in den Notizen stehen, statt geraten zu werden.
 */
const SHARE_NOTE = /^Anteil:[^\S\n]*(.*)$/m;
/** Bis zwei Nachkommastellen (so speichert die Datenbank), mit oder ohne Prozentzeichen. */
const PERCENTAGE = /^(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:%|Prozent)?$/i;

export interface OwnershipShare {
  ownershipPct: number | null;
  /** Notizzeile mit der Angabe im Wortlaut, wenn sie keine eindeutige Prozentangabe ist. */
  shareNote: string | null;
}

export function parseOwnershipShare(value: string): OwnershipShare {
  const share = value.trim();
  if (!share) return { ownershipPct: null, shareNote: null };
  const match = PERCENTAGE.exec(share);
  const percentage = match ? Number(match[1]!.replace(',', '.')) : null;
  return percentage !== null && percentage <= 100
    ? { ownershipPct: percentage, shareNote: null }
    : { ownershipPct: null, shareNote: `Anteil: ${share}` };
}

/** Im Wortlaut gespeicherte Anteilsangabe, sonst null; andere Notizen zählen nicht. */
export function ownershipShareNote(notes: string | null): string | null {
  return SHARE_NOTE.exec(notes ?? '')?.[1]?.trim() || null;
}

/** Vorbelegung des Anteilsfeldes: der Prozentwert, sonst die Angabe im Wortlaut. */
export function ownershipShareText(owner: {
  ownershipPct: string | null;
  shareNote: string | null;
}): string {
  return owner.ownershipPct === null
    ? (owner.shareNote?.trim() ?? '')
    : alsZahltext(Number(owner.ownershipPct));
}
