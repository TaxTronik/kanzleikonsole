import type { SyntheticEvent } from 'react';

/**
 * `onToggle` für ein `<details>` mit eigenem Zustand. React meldet darin auch das Auf- und
 * Zuklappen innerer Bereiche. Schon ein gleichlautender Wert bliebe vorgemerkt und machte
 * eine spätere Änderung während des Renderns rückgängig.
 */
export function ownToggle(open: boolean, setOpen: (open: boolean) => void) {
  return (event: SyntheticEvent<HTMLDetailsElement>) => {
    const shown = event.currentTarget.open;
    if (event.target === event.currentTarget && shown !== open) setOpen(shown);
  };
}
