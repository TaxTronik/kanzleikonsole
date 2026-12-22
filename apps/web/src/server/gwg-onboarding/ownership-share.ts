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
  /** Angabe im Wortlaut, wenn sie keine eindeutige Prozentangabe ist. */
  notes: string | null;
}

export function parseOwnershipShare(value: string): OwnershipShare {
  const share = value.trim();
  if (!share) return { ownershipPct: null, notes: null };
  const match = PERCENTAGE.exec(share);
  const percentage = match ? Number(match[1]!.replace(',', '.')) : null;
  return percentage !== null && percentage <= 100
    ? { ownershipPct: percentage, notes: null }
    : { ownershipPct: null, notes: `Anteil: ${share}` };
}

/** Im Wortlaut gespeicherte Anteilsangabe, sonst null; andere Notizen zählen nicht. */
export function ownershipShareNote(notes: string | null): string | null {
  return SHARE_NOTE.exec(notes ?? '')?.[1]?.trim() || null;
}

/** Vorbelegung des Anteilsfeldes aus dem gespeicherten Stand. */
export function ownershipShareText(owner: {
  ownershipPct: { toString(): string } | null;
  notes: string | null;
}): string {
  return owner.ownershipPct === null
    ? (ownershipShareNote(owner.notes) ?? '')
    : alsZahltext(Number(owner.ownershipPct.toString()));
}

/** Ersetzt nur die Anteilsangabe; Notizen der Kanzlei bleiben erhalten. */
export function withOwnershipShareNote(
  existing: string | null,
  shareNote: string | null,
): string | null {
  const others = (existing ?? '')
    .split('\n')
    .filter((line) => !SHARE_NOTE.test(line))
    .join('\n')
    .trim();
  return [others, shareNote].filter(Boolean).join('\n') || null;
}
