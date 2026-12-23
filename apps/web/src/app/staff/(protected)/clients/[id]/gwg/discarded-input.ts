// =============================================================================
// Eigene, noch nicht gespeicherte Eingaben, die ein fremder Stand ersetzt hat.
//
// Hat jemand anderes Ausweis- oder Rechtsträger-Angaben geändert, zeigt das Formular den
// gespeicherten Stand vollständig; eine Mischung aus beiden Ständen hätte niemand geprüft.
// Was selbst eingegeben war, nennt die Seite dann noch, bis der Hinweis geschlossen oder
// wieder gespeichert wird.
// =============================================================================

/** Bisher ersetzte Eingaben und die des neuen Stands; je Feld gilt die letzte. */
export function discardedInput<T extends object, Known extends Partial<T>>(
  known: Known,
  { open, stored, next }: { open: T; stored: T; next: T },
): Known {
  const lost = (Object.keys(open) as (keyof T)[]).filter(
    (field) => open[field] !== stored[field] && open[field] !== next[field],
  );
  return { ...known, ...Object.fromEntries(lost.map((field) => [field, open[field]])) };
}

export interface DiscardedEntry {
  label: string;
  value: string;
}

/** Zu nennende Eingaben; was inzwischen wieder so im Formular steht, entfällt. */
export function discardedEntries<T extends object>(
  labels: Record<keyof T, string>,
  discarded: Partial<T>,
  shown: Partial<T>,
  text: (value: T[keyof T], field: keyof T) => string = String,
): DiscardedEntry[] {
  return (Object.keys(labels) as (keyof T)[]).flatMap((field) => {
    const value = discarded[field];
    if (value === undefined || value === shown[field]) return [];
    return [{ label: labels[field], value: text(value, field) }];
  });
}
